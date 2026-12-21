// Roda a ponte (ponte/Codigo.gs) no PC, imitando o Apps Script, para testar o app sem publicar nada.
//
//   node teste/ponte-local.mjs [--grok-falso] [--claude-falso] [--groq-falso] [--eleven-falso] [--env <arquivo .env>]
//                              [--drive <pasta>] [--servir] [--testar [audio-de-ditado.webm]]
//
// --grok-falso / --claude-falso   respostas falsas no lugar do Grok (xAI) / Claude (gerar falas)
// --groq-falso                    resposta falsa no lugar do Groq (ditado)
// --eleven-falso                  ElevenLabs falsa (clonar, falar com a voz e trocar a voz; o áudio é um bip .wav)
// --env      lê chaves de verdade de um .env (XAI_API_KEY, ANTHROPIC_API_KEY, API_KEY_GROQ, ELEVENLABS_API_KEY...):
//            Grok, Claude e ElevenLabs GASTAM crédito
// --servir   abre o app em http://127.0.0.1:8786 e a ponte em http://127.0.0.1:8787/exec (senha "teste123");
//            o "Drive" recebe as fotos direto em http://127.0.0.1:8787/envio-drive (como o envio em partes do Google)
// --direto-falha  com --servir: o envio direto das fotos é recusado (CORS), para testar o envio em pedaços pela ponte
// Internet ruim, com --servir: curl "http://127.0.0.1:8787/teste-rede?estado=fora" (corta a conexão), "lenta" (tudo
// demora 8 s, inclusive abrir o app) ou "boa" (volta ao normal).
// --testar   roda a sequência de testes direto na ponte e sai (código 1 se algo falhar); no fim, testa também o
//            ferramentas/baixar_do_drive.mjs contra esta ponte (pastas de rascunho na pasta temporária do sistema)
// O "Drive" falso é uma pasta do PC (--drive); a lixeira dele fica em <pasta>/_lixeira.
// As chaves nunca são impressas.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(AQUI, '..');
const args = process.argv.slice(2);
const opcao = (nome) => { const i = args.indexOf(nome); return i >= 0 ? (args[i + 1] || '') : null; };
const tem = (nome) => args.includes(nome);

const SENHA = 'teste123';
const DRIVE = path.resolve(opcao('--drive') || path.join(os.tmpdir(), 'fk-drive-falso'));
const MARCA = path.join(DRIVE, '.drive-falso');
// Só limpa uma pasta que este teste mesmo criou (tem a marca .drive-falso).
function limparDrive() {
  if (fs.existsSync(DRIVE) && !fs.existsSync(MARCA)) throw new Error(`${DRIVE} já existe e não é um Drive falso; use outra --drive.`);
  fs.rmSync(DRIVE, { recursive: true, force: true });
  fs.mkdirSync(DRIVE, { recursive: true });
  fs.writeFileSync(MARCA, '');
}
const grokFalso = tem('--grok-falso');
const claudeFalso = tem('--claude-falso');
const groqFalso = tem('--groq-falso');
const elevenFalso = tem('--eleven-falso');

function lerChave(arquivo, nomes) {
  if (!arquivo) return '';
  const texto = fs.readFileSync(arquivo, 'utf8');
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && nomes.includes(m[1])) return m[2].replace(/^["']|["']$/g, '');
  }
  return '';
}
const chaveGroq = lerChave(opcao('--env'), ['API_KEY_GROQ', 'GROQ_KEY', 'GROQ_API_KEY']);
const chaveXai = lerChave(opcao('--env'), ['XAI_API_KEY', 'XAI_KEY', 'API_KEY_XAI', 'GROK_KEY', 'API_KEY_GROK']);
const chaveClaude = lerChave(opcao('--env'), ['ANTHROPIC_API_KEY', 'ANTHROPIC_KEY', 'API_KEY_ANTHROPIC', 'CLAUDE_KEY']);
const chaveEleven = lerChave(opcao('--env'), ['ELEVENLABS_API_KEY', 'ELEVEN_KEY', 'ELEVEN_API_KEY', 'XI_API_KEY']);

// ------------------------------------------------------------------ imitações do Apps Script

const propriedades = new Map([['SENHA', SENHA]]);
if (chaveGroq || groqFalso) propriedades.set('GROQ_KEY', chaveGroq || 'falsa');
if (chaveXai || grokFalso) propriedades.set('XAI_KEY', chaveXai || 'falsa');
if (chaveClaude || claudeFalso) propriedades.set('ANTHROPIC_KEY', chaveClaude || 'falsa');
if (chaveEleven || elevenFalso) propriedades.set('ELEVEN_KEY', chaveEleven || 'falsa');
let grokRecusaFormato = false; // para testar: a xAI recusa (400) o pedido completo e a ponte tenta o básico

// Como no Apps Script: cada valor guarda no máximo 9 KB.
const guardarPropriedade = (k, v) => {
  if (Buffer.byteLength(String(v)) > 9 * 1024) throw new Error(`Argumento grande demais: ${k} (${Buffer.byteLength(String(v))} bytes)`);
  propriedades.set(k, String(v));
};
const PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (k) => (propriedades.has(k) ? propriedades.get(k) : null),
    setProperty: guardarPropriedade,
    setProperties: (o) => { for (const [k, v] of Object.entries(o)) guardarPropriedade(k, v); },
    deleteProperty: (k) => { propriedades.delete(k); },
    getKeys: () => [...propriedades.keys()],
  }),
};

class BlobFalso {
  constructor(dados, tipo, nome) { this.dados = Buffer.from(dados); this.tipo = tipo; this.nome = nome; }
  getBytes() { return this.dados; }
  getDataAsString() { return this.dados.toString('utf8'); }
  getContentType() { return this.tipo; }
  getName() { return this.nome; }
  setName(n) { this.nome = n; return this; }
}

const Utilities = {
  base64Decode: (s) => Buffer.from(s, 'base64'),
  base64Encode: (b) => Buffer.from(b).toString('base64'),
  newBlob: (dados, tipo, nome) => new BlobFalso(dados, tipo, nome),
  getUuid: () => randomUUID(),
  sleep: () => {},
};

const caminhos = new Map(); // id -> caminho
let proximoId = 1;
function idDe(caminho) {
  for (const [id, c] of caminhos) if (c === caminho) return id;
  const id = 'id' + proximoId++;
  caminhos.set(id, caminho);
  return id;
}
const iterador = (lista) => { let i = 0; return { hasNext: () => i < lista.length, next: () => lista[i++] }; };
const descricoes = new Map();

// O Drive de verdade aceita dois arquivos com o mesmo nome; aqui o segundo fica como "nome~2" no disco.
const semCopia = (nome) => nome.replace(/~\d+$/, '');

class ArquivoFalso {
  constructor(caminho) { this.caminho = caminho; }
  getId() { return idDe(this.caminho); }
  getName() { return semCopia(path.basename(this.caminho)); }
  getParents() { return iterador([new PastaFalsa(path.dirname(this.caminho))]); }
  // Como o Drive de verdade (o app tira o id daqui para trazer a foto).
  getUrl() { return `https://drive.google.com/file/d/${this.getId()}/view?usp=drivesdk`; }
  setDescription(d) { descricoes.set(this.caminho, d); return this; }
  getDescription() { return descricoes.has(this.caminho) ? descricoes.get(this.caminho) : null; }
  getBlob() {
    const ext = path.extname(this.caminho).slice(1).toLowerCase();
    const tipo = { webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav', mp3: 'audio/mpeg', jpg: 'image/jpeg' }[ext] || 'application/octet-stream';
    return new BlobFalso(fs.readFileSync(this.caminho), tipo, this.getName());
  }
  setContent(t) { fs.writeFileSync(this.caminho, t); return this; }
  getSize() { return fs.statSync(this.caminho).size; }
  getLastUpdated() { return new Date(fs.statSync(this.caminho).mtimeMs); }
  isTrashed() { return !fs.existsSync(this.caminho); }
  setTrashed(sim) {
    if (!sim) return this;
    const lixeira = path.join(DRIVE, '_lixeira');
    fs.mkdirSync(lixeira, { recursive: true });
    fs.renameSync(this.caminho, path.join(lixeira, Date.now() + '_' + this.getName()));
    descricoes.delete(this.caminho);
    return this;
  }
}

class PastaFalsa {
  constructor(caminho) { this.caminho = caminho; fs.mkdirSync(caminho, { recursive: true }); }
  getId() { return idDe(this.caminho); }
  getUrl() { return `https://drive.google.com/drive/folders/${this.getId()}`; }
  getName() { return path.basename(this.caminho); }
  getParents() { return iterador([new PastaFalsa(path.dirname(this.caminho))]); }
  isTrashed() { return !fs.existsSync(this.caminho); }
  getFolders() {
    return iterador(fs.readdirSync(this.caminho).map((x) => path.join(this.caminho, x))
      .filter((c) => fs.statSync(c).isDirectory()).map((c) => new PastaFalsa(c)));
  }
  getFiles() {
    return iterador(fs.readdirSync(this.caminho).map((x) => path.join(this.caminho, x))
      .filter((c) => fs.statSync(c).isFile()).map((c) => new ArquivoFalso(c)));
  }
  getFoldersByName(n) {
    const c = path.join(this.caminho, n);
    return iterador(fs.existsSync(c) && fs.statSync(c).isDirectory() ? [new PastaFalsa(c)] : []);
  }
  createFolder(n) { return new PastaFalsa(path.join(this.caminho, n)); }
  getFilesByName(n) {
    const achados = fs.readdirSync(this.caminho).filter((x) => semCopia(x) === n)
      .map((x) => path.join(this.caminho, x)).filter((c) => fs.statSync(c).isFile());
    return iterador(achados.map((c) => new ArquivoFalso(c)));
  }
  createFile(a, conteudo) {
    if (a instanceof BlobFalso) {
      const c = path.join(this.caminho, a.getName());
      fs.writeFileSync(c, a.getBytes());
      return new ArquivoFalso(c);
    }
    const c = path.join(this.caminho, a);
    fs.writeFileSync(c, conteudo);
    return new ArquivoFalso(c);
  }
}

const DriveApp = {
  getRootFolder: () => new PastaFalsa(DRIVE),
  getFolderById: (id) => {
    if (!caminhos.has(id)) throw new Error('Pasta não existe: ' + id);
    return new PastaFalsa(caminhos.get(id));
  },
  getFileById: (id) => {
    const c = caminhos.get(id);
    if (!c || !fs.existsSync(c) || !fs.statSync(c).isFile()) throw new Error('Arquivo não existe: ' + id);
    return new ArquivoFalso(c);
  },
};

const TOKEN = 'token-falso';
const ScriptApp = { getOAuthToken: () => TOKEN };

// ------------------------------------------------------------------ envio em partes do Drive (resumable upload), falso
// Serve à ponte (pelo UrlFetchApp falso) e ao navegador (envio direto em /envio-drive, com --servir).

let urlEnvio = 'https://www.googleapis.com/upload/drive/v3/files';
const sessoesEnvio = new Map();
let proximaSessao = 1;
let urlFetchRecusaOrigin = false; // para testar: o Apps Script recusa o cabeçalho Origin
let cortarProximaParte = false;   // para testar: o Drive guarda só metade de um pedaço

function abrirSessaoFalsa(cab, corpo) {
  if (cab.Authorization !== 'Bearer ' + TOKEN) return { codigo: 401, corpo: JSON.stringify({ error: { message: 'Invalid Credentials' } }) };
  const meta = JSON.parse(corpo);
  const total = Number(cab['X-Upload-Content-Length']);
  if (!meta.name || !meta.parents || !caminhos.has(meta.parents[0]) || !(total > 0)) return { codigo: 400, corpo: JSON.stringify({ error: { message: 'Bad Request' } }) };
  const id = 'sessao' + proximaSessao++;
  sessoesEnvio.set(id, { nome: meta.name, pai: meta.parents[0], tipo: meta.mimeType, total, partes: [], recebido: 0, origem: cab.Origin || '' });
  return { codigo: 200, corpo: '', cab: { Location: `${urlEnvio}?uploadType=resumable&upload_id=${id}` } };
}

function parteFalsa(idSessao, faixa, bytes) {
  const s = sessoesEnvio.get(idSessao);
  if (!s) return { codigo: 404, corpo: 'Not Found' };
  if (s.pronto) return { codigo: 200, corpo: JSON.stringify(s.pronto) };
  const continua = () => (s.recebido ? { codigo: 308, corpo: '', cab: { Range: `bytes=0-${s.recebido - 1}` } } : { codigo: 308, corpo: '' });
  let inicio = 0;
  if (faixa) {
    if (/^bytes \*\/\d+$/.test(faixa)) return continua(); // só perguntou quanto chegou
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(faixa);
    if (!m || Number(m[3]) !== s.total || Number(m[2]) - Number(m[1]) + 1 !== bytes.length) return { codigo: 400, corpo: 'Content-Range errado' };
    inicio = Number(m[1]);
  } else if (bytes.length !== s.total) return { codigo: 400, corpo: 'Sem Content-Range e tamanho errado' };
  if (inicio !== s.recebido) return { codigo: 400, corpo: `Começou em ${inicio}, o Drive tem ${s.recebido}` };
  let aceitos = bytes;
  if (cortarProximaParte) { cortarProximaParte = false; aceitos = bytes.subarray(0, Math.floor(bytes.length / 2)); }
  s.partes.push(Buffer.from(aceitos));
  s.recebido += aceitos.length;
  if (s.recebido < s.total) return continua();
  const pasta = caminhos.get(s.pai);
  let destino = path.join(pasta, s.nome);
  for (let n = 2; fs.existsSync(destino); n++) destino = path.join(pasta, `${s.nome}~${n}`);
  fs.writeFileSync(destino, Buffer.concat(s.partes));
  s.pronto = { kind: 'drive#file', id: idDe(destino), name: s.nome, mimeType: s.tipo };
  return { codigo: 200, corpo: JSON.stringify(s.pronto) };
}

function respostaDoEnvio(r) {
  const cab = r.cab || {};
  return { getResponseCode: () => r.codigo, getContentText: () => r.corpo, getAllHeaders: () => cab, getHeaders: () => cab };
}

function envioPeloUrlFetch(url, o) {
  const cab = Object.assign({}, o.headers || {});
  if (cab.Origin && urlFetchRecusaOrigin) throw new Error('Attribute provided with invalid value: Header:Origin');
  pedidosFeitos.push({ url, envio: true, metodo: (o.method || 'get').toLowerCase(), cabecalhos: cab });
  if ((o.method || '').toLowerCase() === 'post') return respostaDoEnvio(abrirSessaoFalsa(cab, o.payload));
  const id = new URL(url).searchParams.get('upload_id');
  const bytes = o.payload ? Buffer.from(o.payload) : Buffer.alloc(0);
  return respostaDoEnvio(parteFalsa(id, cab['Content-Range'], bytes));
}

const pedidosFeitos = [];
const FILHO = `
const p = JSON.parse(require('fs').readFileSync(0, 'utf8'));
(async () => {
  let body = p.corpo;
  if (p.b64 != null) body = Buffer.from(p.b64, 'base64');
  if (p.multipart) {
    body = new FormData();
    for (const [k, v] of Object.entries(p.multipart)) {
      if (v && v.b64 != null) body.append(k, new Blob([Buffer.from(v.b64, 'base64')], { type: v.tipo }), v.nome);
      else body.append(k, String(v));
    }
  }
  const r = await fetch(p.url, { method: p.metodo, headers: p.cabecalhos, body });
  const tudo = Buffer.from(await r.arrayBuffer());
  process.stdout.write(JSON.stringify({ codigo: r.status, b64: tudo.toString('base64'), tipo: r.headers.get('content-type') || '' }));
})().catch((e) => { process.stdout.write(JSON.stringify({ codigo: 599, b64: Buffer.from(String(e)).toString('base64'), tipo: 'text/plain' })); });
`;

function respostaFalsa(codigo, obj) {
  return { getResponseCode: () => codigo, getContentText: () => JSON.stringify(obj) };
}

// Baixar do Drive (GET .../drive/v3/files/<id>?alt=media com Range), falso.
let driveIgnoraFaixa = false; // para testar: o Drive manda o arquivo inteiro mesmo com Range
function baixarDoDriveFalso(url, o) {
  const cab = Object.assign({}, o.headers || {});
  pedidosFeitos.push({ url, baixar: true, cabecalhos: cab });
  if (cab.Authorization !== 'Bearer ' + TOKEN) return { getResponseCode: () => 401, getContentText: () => '{"error":{"message":"Invalid Credentials"}}', getContent: () => Buffer.alloc(0) };
  const id = new URL(url).pathname.split('/').pop();
  const c = caminhos.get(id);
  if (!c || !fs.existsSync(c)) return { getResponseCode: () => 404, getContentText: () => '{"error":{"message":"File not found"}}', getContent: () => Buffer.alloc(0) };
  const tudo = fs.readFileSync(c);
  const m = /^bytes=(\d+)-(\d+)$/.exec(cab.Range || '');
  if (!m || driveIgnoraFaixa) return { getResponseCode: () => 200, getContentText: () => tudo.toString('latin1'), getContent: () => tudo };
  const parte = tudo.subarray(Number(m[1]), Number(m[2]) + 1);
  return { getResponseCode: () => 206, getContentText: () => parte.toString('latin1'), getContent: () => parte };
}

// ------------------------------------------------------------------ ElevenLabs falsa (--eleven-falso)

const vozesFalsas = new Map(); // id -> nome
let elevenTrocaAntiga = false; // para testar: o caminho voice-changer não existe (404) e a ponte usa o speech-to-speech
let elevenSemModelo = false; // para testar: a conta não tem o modelo pedido e a ponte usa o Multilingual v2
const VOZ_DA_BIBLIOTECA = 'bibliotecaXYZ123';

function lerMultipart(tipo, corpo) {
  const m = /boundary=(.+)$/.exec(tipo || '');
  if (!m) return [];
  const partes = [];
  for (const bloco of corpo.toString('latin1').split('--' + m[1])) {
    const i = bloco.indexOf('\r\n\r\n');
    if (i < 0) continue;
    const cab = bloco.slice(0, i);
    const nome = /name="([^"]+)"/.exec(cab);
    if (!nome) continue;
    const arquivo = /filename="([^"]*)"/.exec(cab);
    const tipoParte = /Content-Type: (.+)/i.exec(cab);
    const dados = Buffer.from(bloco.slice(i + 4, bloco.length - 2), 'latin1');
    partes.push({ nome: nome[1], arquivo: arquivo ? arquivo[1] : null, tipo: tipoParte ? tipoParte[1].trim() : null, dados, valor: arquivo ? null : dados.toString('utf8') });
  }
  return partes;
}

// Um bip .wav curtinho no lugar do áudio da ElevenLabs: toca no navegador, para testar a prévia do app.
function bipWav(freq, segundos) {
  const taxa = 16000;
  const n = Math.round(taxa * segundos);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(taxa, 24);
  b.writeUInt32LE(taxa * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * i / taxa) * 8000 * Math.min(1, (n - i) / 800, i / 160)), 44 + i * 2);
  return b;
}

const respostaBinaria = (codigo, bytes, tipo) => ({
  getResponseCode: () => codigo, getContent: () => bytes, getContentText: () => bytes.toString('utf8'), getAllHeaders: () => ({ 'Content-Type': tipo }),
});
const vozNaoExiste = () => respostaFalsa(404, { detail: { status: 'voice_not_found', message: 'A voice with the voice_id was not found.' } });

function elevenFalsa(url, metodo, cab, corpo) {
  if (!cab['xi-api-key']) return respostaFalsa(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } });
  const caminho = new URL(url).pathname.replace(/^\/v1\//, '');
  const existe = (id) => vozesFalsas.has(id) || id === VOZ_DA_BIBLIOTECA;
  let m;
  if (metodo === 'POST' && caminho === 'voices/add') {
    const partes = lerMultipart(cab['Content-Type'], corpo);
    const nome = partes.find((p) => p.nome === 'name');
    if (!nome || !partes.some((p) => p.nome === 'files' && p.arquivo && p.dados.length)) return respostaFalsa(422, { detail: [{ msg: 'Field required' }] });
    const id = 'vozfalsa' + (vozesFalsas.size + 1) + 'abcd';
    vozesFalsas.set(id, nome.valor);
    return respostaFalsa(200, { voice_id: id, requires_verification: false });
  }
  if ((m = /^voices\/([A-Za-z0-9]+)$/.exec(caminho))) {
    if (metodo === 'GET') return existe(m[1]) ? respostaFalsa(200, { voice_id: m[1], name: vozesFalsas.get(m[1]) || 'Voz da biblioteca' }) : vozNaoExiste();
    if (metodo === 'DELETE') return vozesFalsas.delete(m[1]) ? respostaFalsa(200, { status: 'ok' }) : vozNaoExiste();
  }
  if (metodo === 'POST' && (m = /^text-to-speech\/([A-Za-z0-9]+)$/.exec(caminho))) {
    if (!existe(m[1])) return vozNaoExiste();
    const j = JSON.parse(corpo.toString('utf8'));
    if (elevenSemModelo && j.model_id !== 'eleven_multilingual_v2') return respostaFalsa(400, { detail: { status: 'model_not_found', message: 'The model does not exist.' } });
    if (!j.text) return respostaFalsa(422, { detail: [{ msg: 'text: Field required' }] });
    return respostaBinaria(200, bipWav(440, 0.6), 'audio/wav');
  }
  if (metodo === 'POST' && (m = /^(voice-changer|speech-to-speech)\/([A-Za-z0-9]+)$/.exec(caminho))) {
    if (m[1] === 'voice-changer' && elevenTrocaAntiga) return respostaFalsa(404, { detail: 'Not Found' });
    if (!existe(m[2])) return vozNaoExiste();
    const partes = lerMultipart(cab['Content-Type'], corpo);
    if (!partes.some((p) => p.nome === 'audio' && p.dados.length)) return respostaFalsa(422, { detail: [{ msg: 'audio: Field required' }] });
    return respostaBinaria(200, bipWav(660, 0.6), 'audio/wav');
  }
  return respostaFalsa(404, { detail: 'Not Found' });
}

const UrlFetchApp = {
  fetch(url, o) {
    if (url.startsWith(urlEnvio + '?')) return envioPeloUrlFetch(url, o);
    if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) return baixarDoDriveFalso(url, o);
    const cabecalhos = Object.assign({}, o.headers || {});
    if (o.contentType) cabecalhos['Content-Type'] = o.contentType;
    const pedido = { url, metodo: (o.method || 'get').toUpperCase(), cabecalhos };
    let bytes = null;
    if (typeof o.payload === 'string') pedido.corpo = o.payload;
    else if (Array.isArray(o.payload) || Buffer.isBuffer(o.payload)) {
      // Corpo em bytes (o multipart montado à mão pela ponte)
      bytes = Buffer.from(o.payload);
      pedido.b64 = bytes.toString('base64');
    } else if (o.payload) {
      pedido.multipart = {};
      for (const [k, v] of Object.entries(o.payload)) {
        pedido.multipart[k] = v instanceof BlobFalso ? { b64: v.getBytes().toString('base64'), tipo: v.getContentType(), nome: v.getName() } : v;
      }
    }
    const registro = { url, metodo: pedido.metodo, cabecalhos: Object.keys(cabecalhos), corpo: pedido.corpo ? JSON.parse(pedido.corpo) : null, multipart: pedido.multipart ? Object.keys(pedido.multipart) : null };
    if (bytes) registro.partes = lerMultipart(cabecalhos['Content-Type'], bytes).map((p) => ({ nome: p.nome, arquivo: p.arquivo, tipo: p.tipo, tamanho: p.dados.length, valor: p.valor }));
    pedidosFeitos.push(registro);
    if (url.includes('api.elevenlabs.io') && elevenFalso) return elevenFalsa(url, pedido.metodo, cabecalhos, bytes || Buffer.from(pedido.corpo || ''));

    if (url.includes('api.anthropic.com') && claudeFalso) {
      const corpo = JSON.parse(pedido.corpo);
      const falas = {};
      for (const m of corpo.output_config.format.schema.required) falas[m] = [`Fala falsa do Claude para ${m}, porra`, `Outra de ${m}, caralho`, `Mais uma de ${m}`, `Última de ${m}`];
      return respostaFalsa(200, { model: corpo.model, stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(falas) }] });
    }
    if (url.includes('api.x.ai') && grokFalso) {
      const corpo = JSON.parse(pedido.corpo);
      if (grokRecusaFormato && corpo.text) return respostaFalsa(400, { code: 'Client specified an invalid argument', error: 'Argument not supported: text.format' });
      const falas = {};
      for (const m of ['inicio', 'acerta', 'especial', 'apanha', 'arremessado', 'vitoria', 'derrota']) {
        if (corpo.input[1].content.includes(m)) falas[m] = [`"Fala falsa do Grok para ${m}"`, `Outra de ${m}, porra`, `Outra de ${m}, porra`, `- Mais uma de ${m}`];
      }
      // Como a API Responses: o texto vem dentro de output[].content[] (sem output_text pronto).
      return respostaFalsa(200, { model: corpo.model, status: 'completed', output: [
        { type: 'reasoning', summary: [] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '```json\n' + JSON.stringify(falas) + '\n```' }] },
      ] });
    }
    if (url.includes('api.groq.com') && groqFalso && url.includes('transcriptions')) {
      return respostaFalsa(200, { text: 'O Tata é mecânico e bebe pinga.' });
    }
    const saida = execFileSync(process.execPath, ['-e', FILHO], { input: JSON.stringify(pedido), maxBuffer: 96 * 1024 * 1024 });
    const r = JSON.parse(String(saida));
    const tudo = Buffer.from(r.b64 || '', 'base64');
    return respostaBinaria(r.codigo, tudo, r.tipo || '');
  },
};

const contexto = vm.createContext({
  PropertiesService, Utilities, DriveApp, UrlFetchApp, ScriptApp,
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: {
    createTextOutput: (s) => ({ conteudo: s, setMimeType() { return this; } }),
    MimeType: { JSON: 'application/json' },
  },
  MimeType: { PLAIN_TEXT: 'text/plain' },
  console,
});
vm.runInContext(fs.readFileSync(path.join(APP, 'ponte', 'Codigo.gs'), 'utf8'), contexto, { filename: 'Codigo.gs' });

function chamar(pedido) {
  const r = contexto.doPost({ postData: { contents: JSON.stringify(pedido) } });
  return JSON.parse(r.conteudo);
}

// ------------------------------------------------------------------ testes

async function testar(audioDitado) {
  let falhas = 0;
  const ok = (cond, nome, extra) => {
    console.log((cond ? 'OK    ' : 'FALHOU') + '  ' + nome + (extra ? '  ' + extra : ''));
    if (!cond) falhas++;
  };
  limparDrive();

  let r = chamar({ acao: 'testar', senha: 'errada' });
  ok(!r.ok && /Senha/.test(r.erro), 'senha errada é recusada');
  r = chamar({ acao: 'testar', senha: SENHA });
  ok(r.ok && fs.existsSync(path.join(DRIVE, 'Fatal Kombate - Falas')), 'testar cria a pasta raiz', JSON.stringify({ grok: r.grok, claude: r.claude, ditado: r.ditado }));
  ok(r.grok === propriedades.has('XAI_KEY') && r.claude === propriedades.has('ANTHROPIC_KEY') && r.ditado === propriedades.has('GROQ_KEY'), 'testar diz quais chaves a ponte tem');
  ok(r.versao === 7, 'ponte na versão 7 (convite, voz da ElevenLabs e cópia dos personagens)');
  ok(r.eleven === propriedades.has('ELEVEN_KEY'), 'testar diz se a ponte tem a chave da ElevenLabs');
  r = chamar({ acao: 'xyz', senha: SENHA });
  ok(!r.ok, 'ação desconhecida dá erro');
  r = chamar({ acao: 'gerar', senha: SENHA, nome: 'Tata', historia: '' });
  ok(!r.ok && /história/.test(r.erro), 'gerar sem história dá erro');

  const historia = 'O Tata é mecânico, vive sujo de graxa, torce pro Vasco e sofre, bebe Brahma e pinga de alambique no bar do Martins, fala "é nóis" toda hora e jura que já foi pegador.';
  const todos = ['inicio', 'acerta', 'especial', 'apanha', 'arremessado', 'vitoria', 'derrota'];
  if (propriedades.has('XAI_KEY')) {
    const t0 = Date.now();
    r = chamar({ acao: 'gerar', senha: SENHA, ia: 'grok', nome: 'Tata', historia, quantas: 4 });
    ok(r.ok && r.ia === 'grok' && todos.every((m) => Array.isArray(r.falas[m]) && r.falas[m].length >= 3), 'gerar pelo Grok traz os 7 momentos (com o especial)', `${((Date.now() - t0) / 1000).toFixed(1)} s ${r.modelo || ''} ${r.erro || ''}`);
    if (r.ok) for (const m of todos) console.log(`        ${m}: ${r.falas[m].join(' | ')}`);
    if (grokFalso && r.ok) ok(r.falas.acerta[0] === 'Fala falsa do Grok para acerta' && r.falas.acerta.length === 3, 'limpa aspas, travessão e repetidas');
    let p = pedidosFeitos[pedidosFeitos.length - 1];
    ok(p.url === 'https://api.x.ai/v1/responses' && p.corpo.model === 'grok-4.7' && p.corpo.reasoning.effort === 'low'
      && p.corpo.text.format.type === 'json_schema' && p.corpo.text.format.schema.required.join() === todos.join()
      && p.cabecalhos.includes('Authorization') && !('temperature' in p.corpo), 'pedido ao Grok no formato certo (grok-4.7, esforço low)');

    r = chamar({ acao: 'gerar', senha: SENHA, ia: 'grok', modeloGrok: 'grok-4.3', esforco: 'medium', nome: 'Tata', historia, quantas: 3, momentos: ['acerta', 'nada'], jaTem: { acerta: ['Pega essa, arrombado!'] }, extra: 'mais curtas' });
    ok(r.ok && Object.keys(r.falas).join() === 'acerta', 'gerar só um momento (ignora momento inválido)', r.erro || r.falas.acerta.join(' | '));
    p = pedidosFeitos[pedidosFeitos.length - 1];
    ok(p.corpo && p.corpo.input[1].content.includes('Pega essa, arrombado!') && p.corpo.input[1].content.includes('mais curtas'), 'pedido leva as falas que já existem e o pedido extra');
    ok(p.corpo.model === 'grok-4.3' && p.corpo.reasoning.effort === 'medium', 'escolhe o grok-4.3 e o esforço medium');
    r = chamar({ acao: 'gerar', senha: SENHA, ia: 'grok', modeloGrok: 'gpt-qualquer', nome: 'Tata', historia, momentos: ['apanha'] });
    ok(pedidosFeitos[pedidosFeitos.length - 1].corpo.model === 'grok-4.7', 'modelo desconhecido vira grok-4.7');
    if (grokFalso) {
      grokRecusaFormato = true;
      const antes = pedidosFeitos.length;
      r = chamar({ acao: 'gerar', senha: SENHA, ia: 'grok', nome: 'Tata', historia, momentos: ['vitoria'] });
      grokRecusaFormato = false;
      ok(r.ok && r.falas.vitoria.length >= 3 && pedidosFeitos.length === antes + 2 && !pedidosFeitos[pedidosFeitos.length - 1].corpo.text, 'se a xAI recusar o formato, tenta de novo só com o básico', r.erro || '');
    }
  } else {
    r = chamar({ acao: 'gerar', senha: SENHA, ia: 'grok', nome: 'Tata', historia });
    ok(!r.ok && /XAI_KEY/.test(r.erro), 'Grok sem chave avisa');
  }

  if (propriedades.has('ANTHROPIC_KEY')) {
    r = chamar({ acao: 'gerar', senha: SENHA, ia: 'claude', nome: 'Tata', historia, quantas: 4, momentos: ['inicio', 'vitoria'], esforco: 'medium' });
    const p = pedidosFeitos[pedidosFeitos.length - 1];
    ok(r.ok && r.ia === 'claude' && r.falas.vitoria.length >= 3, 'gerar pelo Claude', r.erro || '');
    if (r.ok && !claudeFalso) for (const m of ['inicio', 'vitoria']) console.log(`        ${m}: ${r.falas[m].join(' | ')}`);
    ok(p.corpo.model === 'claude-opus-5-5' && p.corpo.fallbacks === 'default' && p.corpo.output_config.effort === 'medium'
      && p.corpo.output_config.format.schema.required.join() === 'inicio,vitoria' && p.cabecalhos.includes('anthropic-version')
      && p.cabecalhos.includes('anthropic-beta') && p.cabecalhos.includes('x-api-key') && !('temperature' in p.corpo), 'pedido ao Claude no formato certo');
  } else {
    r = chamar({ acao: 'gerar', senha: SENHA, ia: 'claude', nome: 'Tata', historia });
    ok(!r.ok && /ANTHROPIC_KEY/.test(r.erro), 'Claude sem chave avisa');
  }

  const audio = Buffer.from('audio de teste ' + Date.now()).toString('base64');
  const base = { acao: 'salvar', senha: SENHA, personagem: 'Tata', slug: 'tata', mime: 'audio/webm;codecs=opus', momento: 'acerta', texto: 'Pega essa!', resumo: 'resumo 1\n' };
  r = chamar(Object.assign({}, base, { arquivo: 'tata_acerta_1.webm', audio }));
  const pasta = path.join(DRIVE, 'Fatal Kombate - Falas', 'Tata');
  ok(r.ok && fs.existsSync(path.join(pasta, 'tata_acerta_1.webm')) && fs.readFileSync(path.join(pasta, 'tata_falas.txt'), 'utf8') === 'resumo 1\n', 'salvar grava o áudio e o resumo na pasta do personagem', r.erro || '');
  r = chamar(Object.assign({}, base, { arquivo: 'tata_acerta_1.webm', audio: Buffer.from('versao 2').toString('base64'), resumo: 'resumo 2\n' }));
  const lixo = fs.existsSync(path.join(DRIVE, '_lixeira')) ? fs.readdirSync(path.join(DRIVE, '_lixeira')) : [];
  ok(r.ok && fs.readFileSync(path.join(pasta, 'tata_acerta_1.webm'), 'utf8') === 'versao 2' && lixo.length === 1
    && fs.readFileSync(path.join(pasta, 'tata_falas.txt'), 'utf8') === 'resumo 2\n', 'regravar troca o áudio (o velho vai para a lixeira) e o resumo');
  r = chamar(Object.assign({}, base, { arquivo: 'tata_inicio_1.webm', momento: 'inicio', audio }));
  ok(r.ok && fs.readdirSync(path.join(DRIVE, 'Fatal Kombate - Falas')).length === 1, 'segunda fala usa a mesma pasta');
  r = chamar(Object.assign({}, base, { arquivo: '../fora.webm', audio }));
  ok(!r.ok, 'nome de arquivo com ../ é recusado');
  r = chamar(Object.assign({}, base, { arquivo: 'outro_acerta_1.webm', audio }));
  ok(!r.ok, 'arquivo de outro personagem é recusado');
  r = chamar(Object.assign({}, base, { slug: 'Tata X', arquivo: 'tata_acerta_1.webm', audio }));
  ok(!r.ok, 'slug inválido é recusado');
  r = chamar(Object.assign({}, base, { arquivo: 'tata_especial_1.webm', momento: 'especial', audio }));
  ok(r.ok && fs.existsSync(path.join(pasta, 'tata_especial_1.webm')), 'salvar a fala do especial');

  // ---------------------------------------------------------------- fotos
  const fotoBase = { senha: SENHA, personagem: 'Tata', slug: 'tata', angulo: 'frente', arquivo: 'tata_frente.jpg', mime: 'image/jpeg' };
  const foto = Buffer.alloc(10 * 1024 + 7);
  for (let i = 0; i < foto.length; i++) foto[i] = (i * 31 + 7) % 251;
  const pastaFotos = path.join(pasta, 'Fotos');
  const naLixeira = () => (fs.existsSync(path.join(DRIVE, '_lixeira')) ? fs.readdirSync(path.join(DRIVE, '_lixeira')).length : 0);

  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoIniciar', angulo: 'cima', arquivo: 'tata_cima.jpg', tamanho: foto.length }));
  ok(!r.ok && /Ângulo/.test(r.erro), 'foto: ângulo inválido é recusado');
  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoIniciar', arquivo: 'tata_frente.exe', tamanho: foto.length }));
  ok(!r.ok, 'foto: extensão estranha é recusada');
  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoIniciar', arquivo: 'outro_frente.jpg', tamanho: foto.length }));
  ok(!r.ok, 'foto: arquivo de outro personagem é recusado');
  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoIniciar', tamanho: 301 * 1024 * 1024 }));
  ok(!r.ok && /grande demais/.test(r.erro), 'foto: mais de 300 MB é recusada');

  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoIniciar', tamanho: foto.length, origem: 'https://andrecorreadossantos.github.io' }));
  let pedido = pedidosFeitos[pedidosFeitos.length - 1];
  ok(r.ok && r.sessao.startsWith(urlEnvio + '?') && fs.existsSync(pastaFotos)
    && pedido.cabecalhos.Origin === 'https://andrecorreadossantos.github.io' && pedido.cabecalhos.Authorization === 'Bearer ' + TOKEN
    && pedido.cabecalhos['X-Upload-Content-Length'] === String(foto.length), 'foto: abre o envio em partes no Drive (pasta Fotos, com a origem do app)', r.erro || '');
  const sessao1 = r.sessao;
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: sessao1, tamanho: foto.length });
  ok(r.ok && r.completo === false && r.recebido === 0, 'foto: pergunta quanto chegou (nada ainda)');
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: sessao1, tamanho: foto.length, inicio: 0, dados: foto.subarray(0, 4096).toString('base64') });
  pedido = pedidosFeitos[pedidosFeitos.length - 1];
  ok(r.ok && !r.completo && r.recebido === 4096 && pedido.cabecalhos['Content-Range'] === `bytes 0-4095/${foto.length}`, 'foto: primeiro pedaço', r.erro || JSON.stringify(r));
  cortarProximaParte = true;
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: sessao1, tamanho: foto.length, inicio: 4096, dados: foto.subarray(4096, 8192).toString('base64') });
  ok(r.ok && !r.completo && r.recebido === 4096 + 2048, 'foto: o Drive guardou só metade do pedaço e a ponte diz onde continuar', JSON.stringify(r));
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: sessao1, tamanho: foto.length, inicio: r.recebido, dados: foto.subarray(r.recebido).toString('base64') });
  ok(r.ok && r.completo && r.id, 'foto: último pedaço termina o envio', r.erro || '');
  const id1 = r.id;
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: sessao1, tamanho: foto.length });
  ok(r.ok && r.completo && r.id === id1, 'foto: perguntar de novo depois de pronto devolve o mesmo arquivo');
  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoPronta', id: id1 }));
  ok(r.ok && fs.readFileSync(path.join(pastaFotos, 'tata_frente.jpg')).equals(foto) && r.pasta && r.url, 'foto: fotoPronta confere e a foto está inteira no Drive', r.erro || '');

  const lixoAntes = naLixeira();
  urlFetchRecusaOrigin = true;
  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoIniciar', tamanho: 5, origem: 'https://andrecorreadossantos.github.io' }));
  urlFetchRecusaOrigin = false;
  ok(r.ok && !pedidosFeitos[pedidosFeitos.length - 1].cabecalhos.Origin, 'foto: se o Apps Script recusar o Origin, abre o envio sem ele', r.erro || '');
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: r.sessao, tamanho: 5, inicio: 0, dados: Buffer.from('nova!').toString('base64') });
  const id2 = r.id;
  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoPronta', id: id2 }));
  const fotosNoDrive = fs.readdirSync(pastaFotos);
  ok(r.ok && fotosNoDrive.length === 1 && fs.readFileSync(path.join(pastaFotos, fotosNoDrive[0]), 'utf8') === 'nova!' && naLixeira() === lixoAntes + 1,
    'foto: tirar de novo troca a foto (a velha vai para a lixeira)', r.erro || fotosNoDrive.join());

  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoPronta', angulo: 'tras', arquivo: 'tata_tras.jpg', id: id2 }));
  ok(!r.ok, 'foto: fotoPronta recusa nome que não bate');
  const idAudio = idDe(path.join(pasta, 'tata_inicio_1.webm'));
  r = chamar(Object.assign({}, fotoBase, { acao: 'fotoPronta', arquivo: 'tata_frente.jpg', id: idAudio }));
  ok(!r.ok, 'foto: fotoPronta recusa arquivo fora da pasta Fotos');
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: 'https://exemplo.com/upload?upload_id=x', tamanho: 5 });
  ok(!r.ok, 'foto: link de envio que não é do Drive é recusado');
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: urlEnvio + '?uploadType=resumable&upload_id=sumiu', tamanho: 5 });
  ok(r.ok && r.expirou, 'foto: envio que expirou no Drive avisa');
  r = chamar({ acao: 'fotoParte', senha: SENHA, sessao: sessao1, tamanho: foto.length, inicio: foto.length - 2, dados: foto.subarray(0, 4).toString('base64') });
  ok(!r.ok, 'foto: pedaço que passa do tamanho é recusado');

  // ---------------------------------------------------------------- apagar do Drive (vai para a lixeira)
  const apagarBase = { acao: 'apagar', senha: SENHA, personagem: 'Tata', slug: 'tata' };
  let lixo0 = naLixeira();
  r = chamar(Object.assign({}, apagarBase, { tipo: 'audio', arquivo: 'tata_inicio_1.webm', resumo: 'resumo sem o inicio\n' }));
  ok(r.ok && r.apagados === 1 && !fs.existsSync(path.join(pasta, 'tata_inicio_1.webm')) && naLixeira() === lixo0 + 1
    && fs.readFileSync(path.join(pasta, 'tata_falas.txt'), 'utf8') === 'resumo sem o inicio\n', 'apagar: áudio vai para a lixeira e o resumo é reescrito', r.erro || '');
  r = chamar(Object.assign({}, apagarBase, { tipo: 'audio', arquivo: 'tata_inicio_1.webm' }));
  ok(r.ok && r.apagados === 0, 'apagar: áudio que já saiu do Drive não dá erro');
  r = chamar(Object.assign({}, apagarBase, { tipo: 'audio', arquivo: 'tata_falas.txt' }));
  ok(!r.ok && fs.existsSync(path.join(pasta, 'tata_falas.txt')), 'apagar: o resumo não pode ser apagado');
  r = chamar(Object.assign({}, apagarBase, { tipo: 'audio', arquivo: '../tata_acerta_1.webm' }));
  ok(!r.ok, 'apagar: nome com ../ é recusado');
  r = chamar(Object.assign({}, apagarBase, { tipo: 'audio', arquivo: 'tata_frente.jpg' }));
  ok(!r.ok, 'apagar: foto não passa como áudio');
  r = chamar(Object.assign({}, apagarBase, { tipo: 'pasta', arquivo: 'Tata' }));
  ok(!r.ok, 'apagar: tipo desconhecido é recusado');
  r = chamar(Object.assign({}, apagarBase, { tipo: 'foto', angulo: 'tras', arquivo: 'tata_frente.jpg' }));
  ok(!r.ok, 'apagar: foto com ângulo que não bate com o nome é recusada');
  lixo0 = naLixeira();
  r = chamar(Object.assign({}, apagarBase, { tipo: 'foto', angulo: 'frente', arquivo: 'tata_frente.jpg' }));
  ok(r.ok && r.apagados === 1 && !fs.readdirSync(pastaFotos).some((x) => semCopia(x) === 'tata_frente.jpg')
    && naLixeira() === lixo0 + 1 && fs.existsSync(path.join(pasta, 'tata_acerta_1.webm')), 'apagar: foto vai para a lixeira (os áudios ficam)', r.erro || '');

  // ---------------------------------------------------------------- listar e baixar (para o PC)
  r = chamar({ acao: 'listar', senha: SENHA });
  const tataLista = r.ok && r.personagens.find((x) => x.nome === 'Tata');
  const nomesTata = tataLista ? tataLista.arquivos.map((a) => (a.sub ? a.sub + '/' : '') + a.nome).sort() : [];
  ok(r.ok && r.versao === 7 && nomesTata.join() === 'tata_acerta_1.webm,tata_especial_1.webm,tata_falas.txt'
    && tataLista.arquivos.every((a) => a.id && a.tamanho > 0 && a.modificado > 0), 'listar: personagens e arquivos do Drive (sem os da lixeira)', r.erro || nomesTata.join());
  r = chamar({ acao: 'listar', senha: 'errada' });
  ok(!r.ok && /Senha/.test(r.erro), 'listar: senha errada é recusada');
  const audioTata = tataLista.arquivos.find((a) => a.nome === 'tata_acerta_1.webm');
  contexto.PEDACO_BAIXAR = 3;
  r = chamar({ acao: 'baixar', senha: SENHA, id: audioTata.id, inicio: 0 });
  const r2 = chamar({ acao: 'baixar', senha: SENHA, id: audioTata.id, inicio: 3 });
  const pedidoBaixar = pedidosFeitos[pedidosFeitos.length - 1];
  ok(r.ok && r2.ok && Buffer.from(r.dados, 'base64').toString() + Buffer.from(r2.dados, 'base64').toString() === 'versao'
    && r.tamanho === 8 && pedidoBaixar.cabecalhos.Range === 'bytes=3-5' && pedidoBaixar.cabecalhos.Authorization === 'Bearer ' + TOKEN,
  'baixar: manda o arquivo em pedaços (com Range e o token da ponte)', r.erro || r2.erro || '');
  driveIgnoraFaixa = true;
  r = chamar({ acao: 'baixar', senha: SENHA, id: audioTata.id, inicio: 6 });
  driveIgnoraFaixa = false;
  ok(r.ok && Buffer.from(r.dados, 'base64').toString() === ' 2', 'baixar: se o Drive ignorar o Range, a ponte corta o pedaço certo', r.erro || '');
  r = chamar({ acao: 'baixar', senha: SENHA, id: audioTata.id, inicio: 8 });
  ok(r.ok && r.dados === '' && r.tamanho === 8, 'baixar: depois do fim vem vazio');
  contexto.PEDACO_BAIXAR = 8 * 1024 * 1024;
  fs.writeFileSync(path.join(DRIVE, 'segredo.txt'), 'nada a ver com as falas');
  r = chamar({ acao: 'baixar', senha: SENHA, id: idDe(path.join(DRIVE, 'segredo.txt')), inicio: 0 });
  ok(!r.ok && /não é das falas/.test(r.erro), 'baixar: arquivo fora da pasta das falas é recusado', r.erro || '');
  fs.mkdirSync(path.join(DRIVE, 'Outra', 'Coisa'), { recursive: true });
  fs.writeFileSync(path.join(DRIVE, 'Outra', 'Coisa', 'x.txt'), 'x');
  r = chamar({ acao: 'baixar', senha: SENHA, id: idDe(path.join(DRIVE, 'Outra', 'Coisa', 'x.txt')), inicio: 0 });
  ok(!r.ok, 'baixar: arquivo de outra pasta do Drive é recusado');
  r = chamar({ acao: 'baixar', senha: SENHA, id: 'naoexiste', inicio: 0 });
  ok(r.ok && r.sumiu, 'baixar: arquivo que saiu do Drive avisa');
  r = chamar({ acao: 'baixar', senha: SENHA, id: '../x', inicio: 0 });
  ok(!r.ok, 'baixar: id estranho é recusado');

  await testarBaixarNoPc(ok);
  testarConviteEVoz(ok);
  testarCopia(ok);

  if (audioDitado || groqFalso) {
    const b64 = audioDitado ? fs.readFileSync(audioDitado).toString('base64') : Buffer.from('ditado falso').toString('base64');
    r = chamar({ acao: 'transcrever', senha: SENHA, audio: b64, mime: 'audio/webm;codecs=opus' });
    ok(r.ok && r.texto.length > 5, 'transcrever o ditado (Whisper)', r.erro || `"${r.texto}"`);
  }
  console.log(falhas ? `\n${falhas} teste(s) falharam.` : '\nTodos os testes passaram.');
  process.exitCode = falhas ? 1 : 0;
}

// ------------------------------------------------------------------ cópia dos personagens (outro aparelho)

function testarCopia(ok) {
  const raiz = path.join(DRIVE, 'Fatal Kombate - Falas');
  const pastaCopia = path.join(raiz, '_Cópia do app');
  const dono = (acao, mais) => chamar(Object.assign({ acao, senha: SENHA }, mais));
  const tata = { nome: 'Tatá', slug: 'tata', historia: 'Mecânico vascaíno, cachaça é água', falas: { inicio: [{ id: 'f1', texto: 'Chegou o Tatá!', g: null }] } };

  let r = dono('copiaVer', { conhecidas: {} });
  ok(r.ok && Array.isArray(r.copias) && !r.copias.length && !r.ids.length, 'cópia: sem nada guardado, volta vazio', r.erro || '');
  r = dono('copiaSalvar', { id: 'celular01', base: 0, alterado: 1000, dados: tata });
  const v1 = r.versao;
  const arq = path.join(pastaCopia, 'celular01.json');
  ok(r.ok && v1 > 0 && fs.existsSync(arq) && JSON.parse(fs.readFileSync(arq, 'utf8')).dados.nome === 'Tatá',
    'cópia: o personagem vai para "_Cópia do app/<id>.json" no Drive (com acento)', r.erro || '');
  r = dono('copiaVer', { conhecidas: {} });
  ok(r.ok && r.copias.length === 1 && r.copias[0].versao === v1 && r.copias[0].dados.historia === tata.historia && r.copias[0].alterado === 1000
    && r.ids.join() === 'celular01', 'cópia: outro aparelho (que não tem nada) recebe o personagem inteiro');
  r = dono('copiaVer', { conhecidas: { celular01: v1 } });
  ok(r.ok && !r.copias.length && r.ids.join() === 'celular01', 'cópia: quem já tem a versão não recebe de novo');

  // Dois aparelhos: o PC muda a partir da v1; o celular, também da v1, chega depois e leva o conflito.
  const doPc = JSON.parse(JSON.stringify(tata));
  doPc.historia += ', torce pro Vasco';
  r = dono('copiaSalvar', { id: 'celular01', base: v1, alterado: 2000, dados: doPc });
  const v2 = r.versao;
  ok(r.ok && v2 > v1 && !r.conflito, 'cópia: mudou a partir da versão que tem, grava e sobe a versão');
  const doCelular = JSON.parse(JSON.stringify(tata));
  doCelular.falas.inicio.push({ id: 'f2', texto: 'Aqui é Vasco', g: null });
  r = dono('copiaSalvar', { id: 'celular01', base: v1, alterado: 3000, dados: doCelular });
  ok(r.ok && r.conflito && r.atual.versao === v2 && /Vasco/.test(r.atual.dados.historia)
    && JSON.parse(fs.readFileSync(arq, 'utf8')).dados.falas.inicio.length === 1,
    'cópia: outro aparelho mandou antes (versão velha): não grava por cima e devolve a de lá para juntar', JSON.stringify(r).slice(0, 120));
  r = dono('copiaSalvar', { id: 'celular01', base: v2, alterado: 3000, dados: Object.assign({}, doCelular, { historia: doPc.historia }) });
  ok(r.ok && !r.conflito && r.versao > v2, 'cópia: depois de juntar, grava');
  const v3 = r.versao;

  // Apagar: vai para a lixeira, os outros sabem; e quem ainda tinha coisa por subir faz ele voltar.
  dono('copiaSalvar', { id: 'pcnovo001', base: 0, dados: { nome: 'Kinho', falas: {} } });
  r = dono('copiaApagar', { id: 'celular01' });
  const va = r.versao;
  ok(r.ok && va > v3 && !fs.existsSync(arq), 'cópia: apagar põe a cópia na lixeira do Drive');
  r = dono('copiaVer', { conhecidas: { celular01: v3 } });
  const marcaApagado = r.copias.find((c) => c.id === 'celular01');
  ok(r.ok && marcaApagado && marcaApagado.apagado && !r.ids.includes('celular01') && r.ids.includes('pcnovo001'),
    'cópia: quem tinha o personagem fica sabendo que foi apagado');
  r = dono('copiaVer', { conhecidas: {} });
  ok(r.ok && !r.copias.some((c) => c.id === 'celular01'), 'cópia: aparelho que nunca teve o apagado nem fica sabendo');
  r = dono('copiaSalvar', { id: 'celular01', base: v3, dados: doCelular });
  ok(r.ok && r.conflito && r.atual.apagado, 'cópia: mandar um apagado (sem saber) dá conflito com "apagado"');
  r = dono('copiaSalvar', { id: 'celular01', base: va, dados: doCelular });
  ok(r.ok && !r.conflito && fs.existsSync(arq), 'cópia: quem tinha áudio por subir faz ele voltar (manda a partir do apagado)');

  // Recusas e o resto da ponte.
  ok(!dono('copiaSalvar', { id: '../x', base: 0, dados: tata }).ok && !dono('copiaSalvar', { id: 'ABC', base: 0, dados: tata }).ok
    && !dono('copiaApagar', { id: 'a b' }).ok, 'cópia: id estranho é recusado');
  ok(!dono('copiaSalvar', { id: 'celular02', base: 0, dados: 'texto' }).ok && !dono('copiaSalvar', { id: 'celular02', base: 0, dados: [1] }).ok,
    'cópia: cópia que não é um objeto é recusada');
  ok(!chamar({ acao: 'copiaVer', senha: 'errada', conhecidas: {} }).ok, 'cópia: só com a senha');
  r = dono('listar');
  ok(r.ok && !r.personagens.some((p) => p.nome === '_Cópia do app'), 'cópia: o PC (listar) não toma a pasta da cópia por personagem');
  const indice = propriedades.get('COPIA_INDICE');
  fs.rmSync(path.join(pastaCopia, 'pcnovo001.json'));
  r = dono('copiaVer', { conhecidas: { pcnovo001: 1 } });
  ok(r.ok && !r.ids.includes('pcnovo001') && !r.copias.some((c) => c.id === 'pcnovo001'),
    'cópia: arquivo que sumiu do Drive sai da lista (o aparelho que tem manda de novo)');
  // O índice cabe numa Propriedade (9 KB): cheio, saem as marcas de apagado mais velhas.
  const muitos = {};
  for (let i = 0; i < 200; i++) muitos['apagado' + String(i).padStart(3, '0')] = { v: 1000 + i, a: 1000 + i, apagado: true };
  propriedades.set('COPIA_INDICE', JSON.stringify(Object.assign(muitos, JSON.parse(indice))));
  r = dono('copiaSalvar', { id: 'celular03', base: 0, dados: { nome: 'Zé' } });
  const depois = JSON.parse(propriedades.get('COPIA_INDICE'));
  ok(r.ok && propriedades.get('COPIA_INDICE').length <= 8500 && depois.celular03 && depois.celular01 && !depois.apagado000 && depois.apagado199,
    'cópia: índice cheio tira as marcas de apagado mais velhas e guarda o novo', r.erro || String(propriedades.get('COPIA_INDICE').length));
  propriedades.set('COPIA_INDICE', indice);
}

// ------------------------------------------------------------------ convite e voz (ElevenLabs)

function testarConviteEVoz(ok) {
  const raiz = path.join(DRIVE, 'Fatal Kombate - Falas');
  const pasta = path.join(raiz, 'Nena');
  const b64 = (t) => Buffer.from(t).toString('base64');
  const lixeira = () => (fs.existsSync(path.join(DRIVE, '_lixeira')) ? fs.readdirSync(path.join(DRIVE, '_lixeira')).length : 0);
  const marca = (nome) => descricoes.get(path.join(pasta, nome)) || '';
  const ler = (nome) => (fs.existsSync(path.join(pasta, nome)) ? fs.readFileSync(path.join(pasta, nome), 'utf8') : '');
  const ultimo = () => pedidosFeitos[pedidosFeitos.length - 1];
  const dono = (acao, mais) => chamar(Object.assign({ acao, senha: SENHA }, mais));
  const salvarNena = (mais) => dono('salvar', Object.assign({ personagem: 'Nena', slug: 'nena', mime: 'audio/webm', momento: 'acerta', texto: 'Toma!' }, mais));

  // ---------------------------------------------------------------- marca da fala e números
  let r = salvarNena({ arquivo: 'nena_acerta_1.webm', fala: 'falaaaa1', origem: 'app', audio: b64('dono 1') });
  ok(r.ok && r.arquivo === 'nena_acerta_1.webm' && r.n === 1 && r.modificado > 0 && /^\[fala:falaaaa1:app\] Nena - acerta: Toma!/.test(marca('nena_acerta_1.webm')),
    'salvar marca no Drive de qual fala é o áudio e quem gravou', r.erro || marca('nena_acerta_1.webm'));
  r = salvarNena({ arquivo: 'nena_acerta_1.webm', fala: 'falaaaa2', texto: 'Pega!', audio: b64('outro celular') });
  ok(r.ok && r.arquivo === 'nena_acerta_2.webm' && r.n === 2 && ler('nena_acerta_1.webm') === 'dono 1' && ler('nena_acerta_2.webm') === 'outro celular',
    'duas falas com o mesmo número (dois celulares): a segunda vai para o próximo número livre e nenhuma some', r.erro || r.arquivo);
  let lixo0 = lixeira();
  r = salvarNena({ arquivo: 'nena_acerta_1.mp3', mime: 'audio/mpeg', fala: 'falaaaa1', origem: 'ia', audio: b64('voz da ia') });
  ok(r.ok && r.arquivo === 'nena_acerta_1.mp3' && !fs.existsSync(path.join(pasta, 'nena_acerta_1.webm')) && lixeira() === lixo0 + 1
    && /^\[fala:falaaaa1:ia\]/.test(marca('nena_acerta_1.mp3')), 'a mesma fala em outro formato (voz da IA em .mp3) troca o áudio; o velho vai para a lixeira', r.erro || '');
  r = salvarNena({ arquivo: 'nena_vitoria_1.webm', momento: 'vitoria', fala: 'falaaaa3', origem: 'hacker', audio: b64('v') });
  ok(r.ok && /^\[fala:falaaaa3:app\]/.test(marca('nena_vitoria_1.webm')), 'origem desconhecida vira "app"');
  r = salvarNena({ arquivo: 'nena_vitoria_9.webm', momento: 'vitoria', fala: 'Fala Ruim!', audio: b64('v') });
  ok(!r.ok, 'id de fala estranho é recusado');

  // ---------------------------------------------------------------- convite
  const falasNena = {
    inicio: [{ id: 'falainic1', texto: 'Chegou a Nena, cambada! É nóis' }],
    acerta: [{ id: 'falaaaa1', texto: 'Toma!' }, { id: 'falaaaa2', texto: 'Pega!' }],
    vitoria: [{ id: 'falaaaa3', texto: 'Ganhei, otário' }],
    derrota: [{ id: 'faladerr1', texto: 'Foi a cachaça' }, { id: 'Ruim!', texto: 'id ruim' }, { id: 'falavazia', texto: '   ' }],
  };
  r = chamar({ acao: 'conviteCriar', senha: 'errada', slug: 'nena', personagem: 'Nena', falas: falasNena });
  ok(!r.ok && /Senha/.test(r.erro), 'convite: só o dono (com a senha) cria');
  r = dono('conviteCriar', { slug: 'nena', personagem: 'Nena', falas: falasNena, contador: { acerta: 2, vitoria: 1 } });
  const codigo = r.convite;
  ok(r.ok && /^[a-f0-9]{32}$/.test(codigo || '') && propriedades.has('CONVITE_' + codigo), 'convite: conviteCriar devolve o código (guardado nas Propriedades)', r.erro || '');
  const conv = (acao, mais) => chamar(Object.assign({ acao, convite: codigo }, mais));

  r = conv('conviteAbrir');
  ok(r.ok && r.nome === 'Nena' && r.slug === 'nena' && r.falas.inicio[0].texto === 'Chegou a Nena, cambada! É nóis' && r.falas.derrota.length === 1
    && r.falas.acerta[0].arquivo === 'nena_acerta_1.mp3' && r.falas.acerta[0].origem === 'ia' && r.falas.acerta[1].arquivo === 'nena_acerta_2.webm'
    && !r.falas.inicio[0].arquivo && r.contador.acerta === 2 && r.contador.vitoria === 1 && r.contador.inicio === 0
    && !/file:\/\/\/|drive\.google\.com/.test(JSON.stringify(r)) && !('senha' in r), 'convite: o convidado vê só as falas desse personagem (e quais já têm áudio), sem links do Drive', r.erro || '');
  r = conv('salvar', { fala: 'falainic1', arquivo: 'nena_inicio_1.webm', mime: 'audio/webm', audio: b64('convidado inicio'), resumo: 'resumo do convidado', slug: 'tata', personagem: 'Tata', origem: 'ia' });
  ok(r.ok && r.arquivo === 'nena_inicio_1.webm' && ler('nena_inicio_1.webm') === 'convidado inicio'
    && /^\[fala:falainic1:convidado\] Nena - inicio: Chegou a Nena/.test(marca('nena_inicio_1.webm')) && !fs.existsSync(path.join(pasta, 'nena_falas.txt'))
    && !r.url && !r.pasta && !fs.existsSync(path.join(raiz, 'Tata', 'nena_inicio_1.webm')),
  'convite: o convidado grava no personagem do convite (marcado "convidado"), sem mexer no resumo nem receber links', r.erro || marca('nena_inicio_1.webm'));
  r = conv('salvar', { fala: 'falainic1', arquivo: 'nena_acerta_7.webm', mime: 'audio/webm', audio: b64('x') });
  ok(!r.ok, 'convite: arquivo de outro momento é recusado');
  r = conv('salvar', { fala: 'naoexiste1', arquivo: 'nena_acerta_3.webm', mime: 'audio/webm', audio: b64('x') });
  ok(!r.ok && /saiu da lista/.test(r.erro), 'convite: fala que não está no convite é recusada');
  r = conv('salvar', { fala: 'falaaaa2', arquivo: 'nena_acerta_2.webm', mime: 'audio/webm', audio: b64('convidado regrava') });
  ok(r.ok && ler('nena_acerta_2.webm') === 'convidado regrava' && /^\[fala:falaaaa2:convidado\]/.test(marca('nena_acerta_2.webm')), 'convite: regravar troca o áudio da fala', r.erro || '');

  const proibidas = ['gerar', 'transcrever', 'apagar', 'listar', 'baixar', 'testar', 'conviteCriar', 'conviteAtualizar', 'conviteCancelar',
    'sincronizar', 'resumo', 'vozVer', 'vozClonar', 'vozDefinir', 'vozFalar', 'vozTrocar', 'vozApagar', 'copiaVer', 'copiaSalvar',
    'copiaApagar', 'xyz'];
  const passaram = proibidas.filter((acao) => conv(acao, { senha: SENHA, slug: 'nena', tipo: 'audio', arquivo: 'nena_acerta_2.webm', id: 'id1', texto: 'oi',
    audio: b64('x'), codigo, falas: {}, resumo: 'x', consentimento: true, nome: 'Nena', historia: 'h', dados: { nome: 'x' }, base: 0 }).ok);
  ok(!passaram.length && fs.existsSync(path.join(pasta, 'nena_acerta_2.webm')) && propriedades.has('CONVITE_' + codigo),
    'convite: o convidado não gera, não apaga, não lista, não baixa, não mexe na voz nem no convite (nem mandando a senha junto)', passaram.join());
  r = chamar({ acao: 'conviteAbrir', convite: 'f'.repeat(32) });
  const r2 = chamar({ acao: 'conviteAbrir', convite: '../' + codigo });
  ok(!r.ok && r.conviteInvalido && !r2.ok && r2.conviteInvalido, 'convite: código que não existe é recusado');

  const fotoC = Buffer.from('foto do convidado');
  r = conv('fotoIniciar', { angulo: 'frente', arquivo: 'nena_frente.jpg', mime: 'image/jpeg', tamanho: fotoC.length, slug: 'tata', origem: 'https://andrecorreadossantos.github.io' });
  const sessaoC = r.sessao;
  ok(r.ok && sessaoC && !r.pasta && !r.url, 'convite: o convidado abre o envio da foto', r.erro || '');
  const sessaoDono = dono('fotoIniciar', { personagem: 'Nena', slug: 'nena', angulo: 'tras', arquivo: 'nena_tras.jpg', mime: 'image/jpeg', tamanho: 5 }).sessao;
  r = conv('fotoParte', { sessao: sessaoDono, tamanho: 5, inicio: 0, dados: b64('xxxxx') });
  ok(!r.ok && /inválido/.test(r.erro), 'convite: o convidado não manda pedaço para um envio que não é do convite');
  r = conv('fotoParte', { sessao: sessaoC, tamanho: fotoC.length, inicio: 0, dados: fotoC.toString('base64') });
  r = conv('fotoPronta', { angulo: 'frente', arquivo: 'nena_frente.jpg', id: r.id });
  ok(r.ok && !r.url && !r.pasta && !r.fotos && fs.readFileSync(path.join(pasta, 'Fotos', 'nena_frente.jpg')).equals(fotoC), 'convite: a foto do convidado chega na pasta Fotos do personagem', r.erro || '');
  r = conv('fotoIniciar', { angulo: 'frente', arquivo: 'tata_frente.jpg', mime: 'image/jpeg', tamanho: 5 });
  ok(!r.ok, 'convite: foto com o nome de outro personagem é recusada');

  r = dono('conviteAtualizar', { codigo, slug: 'nena', personagem: 'Nena', falas: Object.assign({}, falasNena, { apanha: [{ id: 'falaapan1', texto: 'Ai, porra' }], vitoria: [] }) });
  const aberto = conv('conviteAbrir');
  ok(r.ok && aberto.ok && aberto.falas.apanha[0].texto === 'Ai, porra' && aberto.falas.vitoria.length === 0 && aberto.contador.vitoria === 1
    && aberto.fotos.frente && aberto.fotos.frente.arquivo === 'nena_frente.jpg' && !aberto.fotos.frente.url,
  'convite: o dono muda as falas e o convidado vê as novas (as tiradas somem; o número usado no Drive continua contando)', r.erro || aberto.erro || '');
  r = conv('salvar', { fala: 'falaaaa3', arquivo: 'nena_vitoria_2.webm', mime: 'audio/webm', audio: b64('x') });
  ok(!r.ok && /saiu da lista/.test(r.erro), 'convite: fala que o dono tirou não vai mais para o Drive');
  r = dono('conviteAtualizar', { codigo, slug: 'tata', falas: falasNena });
  ok(!r.ok, 'convite: conviteAtualizar com outro personagem é recusado');

  // Muitas falas com acento: o convite vai em pedaços (cada Propriedade guarda até 9 KB) e volta igual.
  const muitas = {};
  for (const m of ['inicio', 'acerta', 'especial', 'apanha', 'arremessado', 'vitoria', 'derrota']) {
    muitas[m] = Array.from({ length: 40 }, (_, i) => ({ id: `fala${m}${i}`, texto: `${i} ação é cachaça, coração, pé de moleque ${'é'.repeat(30)}` }));
  }
  r = dono('conviteAtualizar', { codigo, slug: 'nena', personagem: 'Nena', falas: muitas });
  const partesGrandes = JSON.parse(propriedades.get('CONVITE_' + codigo)).partes;
  const abertoGrande = conv('conviteAbrir');
  ok(r.ok && partesGrandes > 5 && abertoGrande.ok && abertoGrande.falas.derrota[39].texto === muitas.derrota[39].texto && abertoGrande.falas.inicio.length === 40,
    'convite: muitas falas com acento vão em pedaços de até 9 KB e voltam iguais', r.erro || abertoGrande.erro || `${partesGrandes} pedaços`);
  r = dono('conviteAtualizar', { codigo, slug: 'nena', personagem: 'Nena', falas: falasNena });
  const pedacos = [...propriedades.keys()].filter((k) => k.startsWith('CONVITE_' + codigo + '_'));
  ok(r.ok && pedacos.length === 1, 'convite: com menos falas, os pedaços que sobraram são apagados', pedacos.join());

  // ---------------------------------------------------------------- sincronizar (o dono vê o que o convidado gravou)
  r = dono('sincronizar', { slug: 'nena', personagem: 'Nena' });
  const doConvidado = r.ok && r.audios.find((a) => a.fala === 'falainic1');
  ok(r.ok && doConvidado && doConvidado.origem === 'convidado' && doConvidado.arquivo === 'nena_inicio_1.webm' && doConvidado.n === 1 && doConvidado.url
    && doConvidado.modificado > 0 && r.fotos.frente && r.fotos.frente.url && r.convite === codigo && r.voz === null,
  'sincronizar: o dono vê o que o convidado gravou (de qual fala, quem gravou e o link), a foto e o convite aberto', r.erro || '');
  r = dono('resumo', { slug: 'nena', personagem: 'Nena', resumo: 'Nena\nresumo novo\n' });
  ok(r.ok && ler('nena_falas.txt') === 'Nena\nresumo novo\n', 'resumo: o dono reescreve o resumo das falas');

  // ---------------------------------------------------------------- cancelar
  r = dono('conviteCriar', { slug: 'nena', personagem: 'Nena', falas: falasNena });
  const codigo2 = r.convite;
  ok(r.ok && codigo2 !== codigo && !conv('conviteAbrir').ok && !propriedades.has('CONVITE_' + codigo), 'convite: um link novo para o mesmo personagem cancela o velho');
  r = dono('conviteCancelar', { codigo: codigo2 });
  const sobrou = [...propriedades.keys()].filter((k) => k.includes(codigo2));
  ok(r.ok && r.cancelados === 1 && !sobrou.length && chamar({ acao: 'conviteAbrir', convite: codigo2 }).conviteInvalido,
    'convite: cancelar faz o link parar na hora (e apaga tudo dele)', sobrou.join());
  r = dono('conviteAtualizar', { codigo: codigo2, slug: 'nena', falas: falasNena });
  ok(r.ok && r.cancelado, 'convite: atualizar um convite cancelado avisa o app para esquecer dele');

  // ---------------------------------------------------------------- voz (ElevenLabs)
  if (!elevenFalso) {
    if (!propriedades.has('ELEVEN_KEY')) {
      r = dono('vozClonar', { slug: 'nena', personagem: 'Nena', consentimento: true });
      ok(!r.ok && /ELEVEN_KEY/.test(r.erro), 'voz: sem a chave da ElevenLabs avisa', r.erro || '');
    }
    return;
  }
  r = dono('vozFalar', { slug: 'nena', texto: 'oi' });
  ok(!r.ok && /clone a voz/.test(r.erro), 'voz: sem voz ainda, avisa para clonar');
  r = dono('vozClonar', { slug: 'nena', personagem: 'Nena', listar: true });
  const nomes = r.ok ? r.arquivos.map((a) => a.arquivo) : [];
  ok(r.ok && nomes.join() === 'nena_inicio_1.webm,nena_acerta_2.webm,nena_vitoria_1.webm' && r.arquivos[0].origem === 'convidado' && r.arquivos[0].tamanho > 0,
    'voz: a lista para clonar tem só gravação de gente (a voz da IA fica de fora)', r.erro || nomes.join());
  r = dono('vozClonar', { slug: 'nena', personagem: 'Nena', arquivos: nomes });
  ok(!r.ok && /concordou/.test(r.erro), 'voz: clonar sem o "a pessoa concordou" é recusado');
  r = dono('vozClonar', { slug: 'nena', personagem: 'Nena', arquivos: ['nena_inicio_1.webm', 'nena_acerta_1.mp3', 'nena_acerta_2.webm'], consentimento: true, tirarRuido: true });
  let p = ultimo();
  const campo = (nome) => (p.partes || []).find((x) => x.nome === nome) || {};
  const mandados = (p.partes || []).filter((x) => x.nome === 'files');
  ok(r.ok && r.voz.clonada && r.voz.gravacoes === 2 && JSON.parse(propriedades.get('VOZ_nena')).id === r.voz.id && p.url === 'https://api.elevenlabs.io/v1/voices/add'
    && p.metodo === 'POST' && p.cabecalhos.includes('xi-api-key') && mandados.map((x) => x.arquivo).join() === 'nena_inicio_1.webm,nena_acerta_2.webm'
    && mandados[0].tamanho === 'convidado inicio'.length && campo('name').valor === 'Fatal Kombate - Nena' && campo('remove_background_noise').valor === 'true',
  'voz: clona com as gravações escolhidas (multipart com vários "files"; a da IA não vai)', r.erro || mandados.map((x) => x.arquivo).join());
  const voz1 = r.ok ? r.voz.id : '';
  r = dono('vozFalar', { slug: 'nena', texto: 'Toma, arrombado!', modelo: 'eleven_v3', estabilidade: 0 });
  p = ultimo();
  ok(r.ok && r.mime === 'audio/wav' && Buffer.from(r.audio, 'base64').subarray(0, 4).toString() === 'RIFF' && r.modelo === 'eleven_v3'
    && p.url === `https://api.elevenlabs.io/v1/text-to-speech/${voz1}?output_format=mp3_44100_128` && p.corpo.model_id === 'eleven_v3'
    && p.corpo.voice_settings.stability === 0 && p.corpo.text === 'Toma, arrombado!', 'voz: fala o texto com a voz dele (modelo e jeito escolhidos)', r.erro || '');
  r = dono('vozFalar', { slug: 'nena', texto: 'oi', modelo: 'gpt-voz', estabilidade: 0.33 });
  p = ultimo();
  ok(r.ok && p.corpo.model_id === 'eleven_v4' && p.corpo.voice_settings.stability === 0.5, 'voz: modelo e jeito desconhecidos viram os de sempre (v4, natural)');
  elevenSemModelo = true;
  r = dono('vozFalar', { slug: 'nena', texto: 'oi', modelo: 'eleven_v4' });
  elevenSemModelo = false;
  ok(r.ok && r.modelo === 'eleven_multilingual_v2', 'voz: se a conta não tiver o modelo, usa o Multilingual v2', r.erro || '');
  r = dono('vozFalar', { slug: 'nena', texto: 'x'.repeat(601) });
  ok(!r.ok, 'voz: fala longa demais é recusada');
  const minhaVoz = bipWav(300, 0.4);
  r = dono('vozTrocar', { slug: 'nena', audio: minhaVoz.toString('base64'), mime: 'audio/wav', tirarRuido: true });
  p = ultimo();
  ok(r.ok && Buffer.from(r.audio, 'base64').subarray(0, 4).toString() === 'RIFF' && p.url === `https://api.elevenlabs.io/v1/voice-changer/${voz1}?output_format=mp3_44100_128`
    && campo('model_id').valor === 'eleven_voice_changer_v2' && campo('audio').arquivo === 'minha_voz.wav' && campo('audio').tamanho === minhaVoz.length
    && campo('remove_background_noise').valor === 'true', 'voz: troca a sua voz pela dele (voice changer v2)', r.erro || '');
  elevenTrocaAntiga = true;
  r = dono('vozTrocar', { slug: 'nena', audio: minhaVoz.toString('base64'), mime: 'audio/wav' });
  elevenTrocaAntiga = false;
  ok(r.ok && ultimo().url.includes('/v1/speech-to-speech/') && r.modelo === 'eleven_multilingual_sts_v2', 'voz: sem o caminho novo da troca, usa o speech-to-speech', r.erro || '');
  r = dono('vozClonar', { slug: 'nena', personagem: 'Nena', consentimento: true });
  const voz2 = r.ok ? r.voz.id : '';
  ok(r.ok && voz2 !== voz1 && !vozesFalsas.has(voz1) && vozesFalsas.has(voz2) && r.voz.gravacoes === 3, 'voz: clonar de novo tira a voz velha da ElevenLabs', r.erro || '');
  r = dono('vozDefinir', { slug: 'nena', voz: 'naoexiste123' });
  ok(!r.ok && /404/.test(r.erro) && JSON.parse(propriedades.get('VOZ_nena')).id === voz2, 'voz: ID que não existe na ElevenLabs é recusado (a voz continua a mesma)');
  r = dono('vozDefinir', { slug: 'nena', voz: VOZ_DA_BIBLIOTECA });
  ok(r.ok && r.voz.nome === 'Voz da biblioteca' && !r.voz.clonada && !vozesFalsas.has(voz2), 'voz: usar uma voz da ElevenLabs pelo ID (a clonada antes sai de lá)', r.erro || '');
  r = dono('vozVer', { slug: 'nena' });
  ok(r.ok && r.voz.id === VOZ_DA_BIBLIOTECA, 'voz: vozVer diz a voz do personagem');
  r = dono('vozApagar', { slug: 'nena' });
  ok(r.ok && !r.apagadaNaEleven && !propriedades.has('VOZ_nena'), 'voz: tirar a voz (a da biblioteca não é apagada da ElevenLabs)');
}

// ------------------------------------------------------------------ baixar no PC (ferramentas/baixar_do_drive.mjs)

async function testarBaixarNoPc(ok) {
  const BASE = path.join(os.tmpdir(), 'fk-baixar-teste');
  const MARCA_PC = path.join(BASE, '.baixar-teste');
  if (fs.existsSync(BASE) && !fs.existsSync(MARCA_PC)) { ok(false, `baixar no PC: ${BASE} já existe e não é deste teste`); return; }
  fs.rmSync(BASE, { recursive: true, force: true });
  fs.mkdirSync(BASE, { recursive: true });
  fs.writeFileSync(MARCA_PC, '');
  const destino = path.join(BASE, 'arquivos');
  const controle = path.join(destino, '_do_celular');
  const vozes = path.join(BASE, 'vozes');
  fs.mkdirSync(vozes, { recursive: true });
  const temFfmpeg = !spawnSync('ffmpeg', ['-version']).error;

  let modo = 'normal'; // 'velha': responde como a ponte de antes (sem "listar")
  const servidor = http.createServer((req, res) => {
    const pedacos = [];
    req.on('data', (c) => pedacos.push(c));
    req.on('end', () => {
      let conteudo;
      if (modo === 'velha') conteudo = JSON.stringify({ ok: false, erro: 'Ação desconhecida: listar' });
      else conteudo = (req.method === 'GET' ? contexto.doGet() : contexto.doPost({ postData: { contents: Buffer.concat(pedacos).toString('utf8') } })).conteudo;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(conteudo);
    });
  });
  await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  const link = `http://127.0.0.1:${servidor.address().port}/exec`;
  const config = (senha) => { fs.mkdirSync(controle, { recursive: true }); fs.writeFileSync(path.join(controle, 'ponte.env'), `PONTE_LINK=${link}\nPONTE_SENHA=${senha}\n`); };
  const registro = () => (fs.existsSync(path.join(controle, 'registro.txt')) ? fs.readFileSync(path.join(controle, 'registro.txt'), 'utf8') : '');
  const rodar = async (...mais) => {
    const antes = registro().length;
    const filho = spawn(process.execPath, [path.join(APP, 'ferramentas', 'baixar_do_drive.mjs'), '--destino', destino, '--pasta', controle, '--vozes', vozes, ...mais], { stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    filho.stdout.on('data', (c) => { saida += c; });
    filho.stderr.on('data', (c) => { saida += c; });
    const codigo = await new Promise((fim) => filho.on('close', fim));
    return { codigo, saida, novo: registro().slice(antes) };
  };
  const audioDeVerdade = (arquivo, filtro) => {
    const r = spawnSync('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-f', 'lavfi', '-i', filtro, '-c:a', 'libopus', '-b:a', '48k', arquivo]);
    return r.status === 0 ? fs.readFileSync(arquivo) : null;
  };
  const somA = temFfmpeg ? audioDeVerdade(path.join(BASE, 'a.webm'), 'sine=frequency=440:duration=0.8') : Buffer.from('audio A');
  const somB = temFfmpeg ? audioDeVerdade(path.join(BASE, 'b.webm'), 'sine=frequency=660:duration=0.6') : Buffer.from('audio B');
  const mudo = temFfmpeg ? audioDeVerdade(path.join(BASE, 'm.webm'), 'anullsrc=r=48000:cl=mono:d=0.5') : Buffer.from('mudo');
  const salvarAudio = (arquivo, bytes, momento) => chamar({ acao: 'salvar', senha: SENHA, personagem: 'Zé Pinga', slug: 'ze_pinga', arquivo, momento,
    mime: 'audio/webm;codecs=opus', texto: 'fala', audio: bytes.toString('base64'), resumo: 'Zé Pinga\n' + arquivo + '\n' });

  try {
    // Sem link e senha: a tarefa agendada fica quieta; à mão, avisa.
    let r = await rodar('--agendado');
    ok(r.codigo === 0 && r.novo === '' && !fs.existsSync(path.join(destino, 'Tata')), 'PC: agendado, sem o ponte.env não faz nada nem escreve no registro', r.novo.trim());
    r = await rodar();
    ok(r.codigo === 0 && /Falta o link/.test(r.novo) && !fs.existsSync(path.join(destino, 'Tata')), 'PC: sem o ponte.env só avisa (rode o Baixar do celular.cmd)', r.novo.trim());
    config('errada');
    r = await rodar();
    ok(/Senha errada/.test(r.novo) && !fs.existsSync(path.join(destino, 'Tata')), 'PC: senha errada não baixa nada', r.novo.trim());
    config(SENHA);
    modo = 'velha';
    r = await rodar();
    modo = 'normal';
    ok(/desatualizada/.test(r.novo) && !fs.existsSync(path.join(destino, 'Tata')), 'PC: ponte velha avisa para colar a versão 5', r.novo.trim());

    // Primeira vez: cria a pasta do personagem, baixa áudios, resumo e foto, e põe as falas no jogo.
    salvarAudio('ze_pinga_acerta_1.webm', somA, 'acerta');
    salvarAudio('ze_pinga_especial_1.webm', somB, 'especial');
    salvarAudio('ze_pinga_apanha_1.webm', mudo, 'apanha');
    fs.writeFileSync(path.join(vozes, 'ze_pinga_inicio_1.ogg'), 'feito à mão');
    salvarAudio('ze_pinga_inicio_1.webm', somA, 'inicio');
    const foto = Buffer.alloc(30000);
    for (let i = 0; i < foto.length; i++) foto[i] = (i * 13 + 5) % 256;
    let f = chamar({ acao: 'fotoIniciar', senha: SENHA, personagem: 'Zé Pinga', slug: 'ze_pinga', angulo: 'frente', arquivo: 'ze_pinga_frente.jpg', mime: 'image/jpeg', tamanho: foto.length });
    f = chamar({ acao: 'fotoParte', senha: SENHA, sessao: f.sessao, tamanho: foto.length, inicio: 0, dados: foto.toString('base64') });
    chamar({ acao: 'fotoPronta', senha: SENHA, personagem: 'Zé Pinga', slug: 'ze_pinga', angulo: 'frente', arquivo: 'ze_pinga_frente.jpg', id: f.id });
    contexto.PEDACO_BAIXAR = 4096; // a foto vem em vários pedaços
    r = await rodar();
    const ze = path.join(destino, 'Zé Pinga');
    const falas = path.join(ze, 'falas do celular');
    const fotos = path.join(ze, 'fotos do celular');
    const ler = (c) => (fs.existsSync(c) ? fs.readFileSync(c) : Buffer.alloc(0));
    ok(r.codigo === 0 && fs.existsSync(path.join(destino, 'Tata')) && ler(path.join(falas, 'ze_pinga_acerta_1.webm')).equals(somA)
      && ler(path.join(falas, 'ze_pinga_especial_1.webm')).equals(somB) && /ze_pinga_apanha_1/.test(ler(path.join(falas, 'ze_pinga_falas.txt')).toString()) === false
      && ler(path.join(falas, 'ze_pinga_falas.txt')).toString().startsWith('Zé Pinga') && ler(path.join(fotos, 'ze_pinga_frente.jpg')).equals(foto)
      && /Pasta nova do personagem: arquivos\/Zé Pinga/.test(r.novo), 'PC: cria a pasta de cada personagem e baixa áudios, resumo e foto (em pedaços) iguais aos do Drive', r.novo.trim().split('\n').slice(-4).join(' | '));
    const ogg = (n) => path.join(vozes, n + '.ogg');
    const ehOgg = (c) => fs.existsSync(c) && fs.readFileSync(c).subarray(0, 4).toString() === 'OggS';
    if (temFfmpeg) {
      ok(ehOgg(ogg('ze_pinga_acerta_1')) && ehOgg(ogg('ze_pinga_especial_1')) && !fs.existsSync(ogg('ze_pinga_apanha_1')) && /Sem som/.test(r.novo),
        'PC: as falas vão para o jogo em .ogg (a sem som não vai)', fs.readdirSync(vozes).join());
      ok(fs.readFileSync(ogg('ze_pinga_inicio_1'), 'utf8') === 'feito à mão' && /já tem ze_pinga_inicio_1\.ogg/.test(r.novo), 'PC: não troca uma fala do jogo feita fora do app', '');
      const sonda = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,channels,sample_rate', '-of', 'csv=p=0', ogg('ze_pinga_acerta_1')], { encoding: 'utf8' });
      ok(String(sonda.stdout).trim() === 'vorbis,48000,1', 'PC: .ogg Vorbis mono 48 kHz, como o levar_para_o_jogo.sh', String(sonda.stdout).trim());
    }
    const mtime = fs.statSync(path.join(fotos, 'ze_pinga_frente.jpg')).mtimeMs;
    const pedidosAntes = pedidosFeitos.length;
    r = await rodar();
    const agendadoSemNada = await rodar('--agendado');
    ok(agendadoSemNada.novo === '', 'PC: agendado, sem nada novo não escreve no registro', agendadoSemNada.novo.trim());
    ok(/Nada novo no Drive/.test(r.novo) && fs.statSync(path.join(fotos, 'ze_pinga_frente.jpg')).mtimeMs === mtime
      && pedidosFeitos.slice(pedidosAntes).every((p) => !p.baixar), 'PC: da segunda vez, sem nada novo, não baixa de novo', r.novo.trim());

    // Regravou no celular: a velha (e o .ogg dela) vai para "antigas" e a nova entra.
    salvarAudio('ze_pinga_acerta_1.webm', somB, 'acerta');
    r = await rodar();
    const antigas = path.join(falas, 'antigas');
    const naAntigas = fs.existsSync(antigas) ? fs.readdirSync(antigas) : [];
    ok(ler(path.join(falas, 'ze_pinga_acerta_1.webm')).equals(somB) && naAntigas.some((x) => x.endsWith('_ze_pinga_acerta_1.webm'))
      && !naAntigas.some((x) => x.endsWith('_falas.txt')) && ler(path.join(falas, 'ze_pinga_falas.txt')).toString().includes('acerta_1')
      && (!temFfmpeg || (naAntigas.some((x) => x.endsWith('_ze_pinga_acerta_1.ogg')) && ehOgg(ogg('ze_pinga_acerta_1')))),
    'PC: fala regravada no celular troca a do PC e a do jogo (a velha fica em "antigas")', naAntigas.join());

    // Apagou no celular: sai do PC e do jogo, mas fica em "antigas" (nada é apagado).
    chamar({ acao: 'apagar', senha: SENHA, personagem: 'Zé Pinga', slug: 'ze_pinga', tipo: 'audio', arquivo: 'ze_pinga_especial_1.webm' });
    r = await rodar();
    const naAntigas2 = fs.readdirSync(antigas);
    ok(!fs.existsSync(path.join(falas, 'ze_pinga_especial_1.webm')) && !fs.existsSync(ogg('ze_pinga_especial_1'))
      && naAntigas2.some((x) => x.endsWith('_ze_pinga_especial_1.webm')) && (!temFfmpeg || naAntigas2.some((x) => x.endsWith('_ze_pinga_especial_1.ogg')))
      && /Apagado no celular/.test(r.novo), 'PC: fala apagada no celular sai do PC e do jogo e fica em "antigas"', r.novo.trim());

    // --apagar (a fala que saiu da lista do app pelo ✕ e não mostra mais o 🗑): vai para a lixeira do Drive e, na
    // mesma vez, sai do PC e do jogo para "antigas". Um nome que não está no Drive só avisa.
    r = await rodar('--apagar', 'ze_pinga_acerta_1.webm,ze_pinga_vitoria_9.webm');
    const naAntigas3 = fs.readdirSync(antigas);
    const noDrive = chamar({ acao: 'listar', senha: SENHA }).personagens.flatMap((x) => x.arquivos.map((a) => a.nome));
    ok(!fs.existsSync(path.join(falas, 'ze_pinga_acerta_1.webm')) && !fs.existsSync(ogg('ze_pinga_acerta_1')) && !noDrive.includes('ze_pinga_acerta_1.webm')
      && naAntigas3.filter((x) => x.endsWith('_ze_pinga_acerta_1.webm')).length === 2 && /lixeira do Drive/.test(r.novo)
      && /não achei ze_pinga_vitoria_9\.webm/.test(r.novo) && fs.existsSync(path.join(falas, 'ze_pinga_falas.txt')),
    'PC: --apagar põe a fala na lixeira do Drive e guarda a do PC e a do jogo em "antigas"', r.novo.trim());

    // Tirou a foto de novo: a nova entra, a velha fica em "antigas".
    const foto2 = Buffer.from('foto nova do Zé');
    f = chamar({ acao: 'fotoIniciar', senha: SENHA, personagem: 'Zé Pinga', slug: 'ze_pinga', angulo: 'frente', arquivo: 'ze_pinga_frente.jpg', mime: 'image/jpeg', tamanho: foto2.length });
    f = chamar({ acao: 'fotoParte', senha: SENHA, sessao: f.sessao, tamanho: foto2.length, inicio: 0, dados: foto2.toString('base64') });
    chamar({ acao: 'fotoPronta', senha: SENHA, personagem: 'Zé Pinga', slug: 'ze_pinga', angulo: 'frente', arquivo: 'ze_pinga_frente.jpg', id: f.id });
    r = await rodar();
    const fotosAntigas = path.join(fotos, 'antigas');
    ok(ler(path.join(fotos, 'ze_pinga_frente.jpg')).equals(foto2) && fs.existsSync(fotosAntigas)
      && fs.readdirSync(fotosAntigas).some((x) => x.endsWith('_ze_pinga_frente.jpg') && fs.readFileSync(path.join(fotosAntigas, x)).equals(foto)),
    'PC: foto tirada de novo troca a do PC (a velha fica em "antigas")', r.novo.trim());

    // A fala mudou de formato no Drive (a voz da IA em .mp3 ou .wav no lugar do .webm gravado): o .webm e o .ogg
    // velhos vão para "antigas" e o .ogg novo sai do arquivo novo, na mesma vez.
    const salvarVitoria = (arquivo, bytes, mime) => chamar({ acao: 'salvar', senha: SENHA, personagem: 'Zé Pinga', slug: 'ze_pinga', arquivo,
      momento: 'vitoria', mime, texto: 'ganhei', fala: 'falavit01', origem: 'app', audio: bytes.toString('base64') });
    salvarVitoria('ze_pinga_vitoria_1.webm', somA, 'audio/webm');
    await rodar();
    const oggVitoria = temFfmpeg && ehOgg(ogg('ze_pinga_vitoria_1')) ? fs.readFileSync(ogg('ze_pinga_vitoria_1')) : Buffer.alloc(0);
    salvarVitoria('ze_pinga_vitoria_1.wav', bipWav(523, 0.7), 'audio/wav');
    r = await rodar();
    const naAntigas4 = fs.readdirSync(antigas);
    ok(!fs.existsSync(path.join(falas, 'ze_pinga_vitoria_1.webm')) && ler(path.join(falas, 'ze_pinga_vitoria_1.wav')).length > 1000
      && naAntigas4.some((x) => x.endsWith('_ze_pinga_vitoria_1.webm'))
      && (!temFfmpeg || (oggVitoria.length > 0 && ehOgg(ogg('ze_pinga_vitoria_1')) && !fs.readFileSync(ogg('ze_pinga_vitoria_1')).equals(oggVitoria)
        && naAntigas4.some((x) => x.endsWith('_ze_pinga_vitoria_1.ogg')))),
    'PC: a fala que mudou de formato no Drive (.webm → .wav/.mp3 da voz da IA) troca a do jogo na mesma vez', r.novo.trim());

    // Outra janela já baixando: esta para sem mexer.
    fs.writeFileSync(path.join(controle, 'baixando.trava'), JSON.stringify({ pid: process.pid, quando: Date.now() }));
    r = await rodar();
    ok(/Já está baixando/.test(r.novo) && fs.existsSync(path.join(controle, 'baixando.trava')), 'PC: duas vezes ao mesmo tempo não baixam juntas', r.novo.trim());
    fs.rmSync(path.join(controle, 'baixando.trava'), { force: true });

    // Sem internet (ponte fora do ar): avisa e não mexe em nada.
    await new Promise((fim) => servidor.close(fim));
    const antesDeFora = fs.readdirSync(falas).join();
    r = await rodar();
    ok(r.codigo === 0 && /Não deu para falar com a ponte/.test(r.novo) && fs.readdirSync(falas).join() === antesDeFora, 'PC: sem internet só avisa e tenta na próxima vez', r.novo.trim());
    r = await rodar('--agendado');
    ok(r.novo === '', 'PC: agendado, o mesmo aviso de sem internet não se repete no registro', r.novo.trim());
    ok(!/teste123/.test(registro()) && !/teste123/.test(r.saida), 'PC: a senha não aparece no registro');
  } finally {
    contexto.PEDACO_BAIXAR = 8 * 1024 * 1024;
    if (servidor.listening) servidor.close();
  }
}

// ------------------------------------------------------------------ servidores

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };

let rede = 'boa'; // com --servir: 'fora' corta a conexão, 'lenta' demora 8 s para responder

function comRede(req, fazer) {
  if (rede === 'fora') { req.socket.destroy(); return; }
  if (rede === 'lenta') { setTimeout(fazer, 8000); return; }
  fazer();
}

function servir() {
  if (!fs.existsSync(DRIVE)) { fs.mkdirSync(DRIVE, { recursive: true }); fs.writeFileSync(MARCA, ''); }
  http.createServer((req, res) => comRede(req, () => {
    const url = new URL(req.url, 'http://x');
    let arq = path.normalize(path.join(APP, decodeURIComponent(url.pathname)));
    if (!arq.startsWith(APP)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(arq) && fs.statSync(arq).isDirectory()) arq = path.join(arq, 'index.html');
    if (!fs.existsSync(arq)) { res.writeHead(404).end('não achei'); return; }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(arq).pipe(res);
  })).listen(8786, '127.0.0.1');

  // A ponte abre as sessões de envio aqui mesmo, para o navegador poder mandar a foto direto.
  urlEnvio = 'http://127.0.0.1:8787/envio-drive';
  contexto.URL_ENVIO_DRIVE = urlEnvio;
  const diretoFalha = tem('--direto-falha');

  http.createServer((req, res) => {
    if (req.url.startsWith('/teste-rede')) {
      rede = new URL(req.url, 'http://x').searchParams.get('estado') || 'boa';
      console.log(new Date().toLocaleTimeString('pt-BR'), 'internet de teste:', rede);
      res.writeHead(200).end(rede);
      return;
    }
    comRede(req, () => responderPonte(req, res));
  }).listen(8787, '127.0.0.1');

  function responderPonte(req, res) {
    if (req.url.startsWith('/envio-drive')) {
      // Como o envio em partes do Google: aceita o navegador de outro site (CORS) com a origem que abriu a sessão.
      const id = new URL(req.url, 'http://x').searchParams.get('upload_id');
      const s = sessoesEnvio.get(id);
      if (diretoFalha || !s || (s.origem && req.headers.origin !== s.origem)) { res.writeHead(404).end('Not Found'); return; }
      const cors = {
        'Access-Control-Allow-Origin': req.headers.origin || '*',
        'Access-Control-Allow-Methods': 'PUT',
        'Access-Control-Allow-Headers': 'content-type, content-range',
        'Access-Control-Expose-Headers': 'Range',
      };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
      const pedacos = [];
      req.on('data', (c) => pedacos.push(c));
      req.on('end', () => {
        const r = parteFalsa(id, req.headers['content-range'], Buffer.concat(pedacos));
        console.log(new Date().toLocaleTimeString('pt-BR'), 'drive: envio direto', id, '->', r.codigo);
        res.writeHead(r.codigo, Object.assign({}, cors, r.cab || {})).end(r.corpo);
      });
      return;
    }
    // Como o Apps Script: não responde à consulta prévia (OPTIONS) e libera a leitura da resposta para qualquer site.
    if (req.method === 'OPTIONS') { res.writeHead(405).end(); return; }
    if (!req.url.startsWith('/exec')) { res.writeHead(404).end(); return; }
    const pedacos = [];
    req.on('data', (c) => pedacos.push(c));
    req.on('end', () => {
      let saida;
      if (req.method === 'GET') saida = contexto.doGet();
      else {
        const corpo = Buffer.concat(pedacos).toString('utf8');
        let acao = '?';
        try { acao = JSON.parse(corpo).acao; } catch (x) { /* nada */ }
        saida = contexto.doPost({ postData: { contents: corpo } });
        console.log(new Date().toLocaleTimeString('pt-BR'), 'ponte:', acao, '->', saida.conteudo.slice(0, 160));
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(saida.conteudo);
    });
  }
  console.log(`App: http://127.0.0.1:8786/   Ponte: http://127.0.0.1:8787/exec   Senha: ${SENHA}   Drive falso: ${DRIVE}`);
  console.log(`Link de configuração: http://127.0.0.1:8786/#ponte=${encodeURIComponent('http://127.0.0.1:8787/exec')}&senha=${SENHA}`);
}

if (tem('--testar')) {
  const i = args.indexOf('--testar');
  const audio = args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
  await testar(audio);
} else if (tem('--servir')) {
  servir();
} else {
  console.log('Use --testar ou --servir. Veja o começo deste arquivo.');
}
