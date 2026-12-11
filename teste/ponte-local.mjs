// Roda a ponte (ponte/Codigo.gs) no PC, imitando o Apps Script, para testar o app sem publicar nada.
//
//   node teste/ponte-local.mjs [--grok-falso] [--claude-falso] [--groq-falso] [--env <arquivo .env>]
//                              [--drive <pasta>] [--servir] [--testar [audio-de-ditado.webm]]
//
// --grok-falso / --claude-falso   respostas falsas no lugar do Grok (xAI) / Claude (gerar falas)
// --groq-falso                    resposta falsa no lugar do Groq (ditado)
// --env      lê chaves de verdade de um .env (XAI_API_KEY, ANTHROPIC_API_KEY, API_KEY_GROQ...): Grok e Claude GASTAM crédito
// --servir   abre o app em http://127.0.0.1:8786 e a ponte em http://127.0.0.1:8787/exec (senha "teste123");
//            o "Drive" recebe as fotos direto em http://127.0.0.1:8787/envio-drive (como o envio em partes do Google)
// --direto-falha  com --servir: o envio direto das fotos é recusado (CORS), para testar o envio em pedaços pela ponte
// Internet ruim, com --servir: curl "http://127.0.0.1:8787/teste-rede?estado=fora" (corta a conexão), "lenta" (tudo
// demora 8 s, inclusive abrir o app) ou "boa" (volta ao normal).
// --testar   roda a sequência de testes direto na ponte e sai (código 1 se algo falhar)
// O "Drive" falso é uma pasta do PC (--drive); a lixeira dele fica em <pasta>/_lixeira.
// As chaves nunca são impressas.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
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

// ------------------------------------------------------------------ imitações do Apps Script

const propriedades = new Map([['SENHA', SENHA]]);
if (chaveGroq || groqFalso) propriedades.set('GROQ_KEY', chaveGroq || 'falsa');
if (chaveXai || grokFalso) propriedades.set('XAI_KEY', chaveXai || 'falsa');
if (chaveClaude || claudeFalso) propriedades.set('ANTHROPIC_KEY', chaveClaude || 'falsa');
let grokRecusaFormato = false; // para testar: a xAI recusa (400) o pedido completo e a ponte tenta o básico

const PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (k) => (propriedades.has(k) ? propriedades.get(k) : null),
    setProperty: (k, v) => { propriedades.set(k, String(v)); },
  }),
};

class BlobFalso {
  constructor(dados, tipo, nome) { this.dados = Buffer.from(dados); this.tipo = tipo; this.nome = nome; }
  getBytes() { return this.dados; }
  getContentType() { return this.tipo; }
  getName() { return this.nome; }
}

const Utilities = {
  base64Decode: (s) => Buffer.from(s, 'base64'),
  newBlob: (dados, tipo, nome) => new BlobFalso(dados, tipo, nome),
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
  getUrl() { return 'file:///' + this.caminho.replace(/\\/g, '/'); }
  setDescription(d) { descricoes.set(this.caminho, d); return this; }
  setContent(t) { fs.writeFileSync(this.caminho, t); return this; }
  isTrashed() { return !fs.existsSync(this.caminho); }
  setTrashed(sim) {
    if (!sim) return this;
    const lixeira = path.join(DRIVE, '_lixeira');
    fs.mkdirSync(lixeira, { recursive: true });
    fs.renameSync(this.caminho, path.join(lixeira, Date.now() + '_' + this.getName()));
    return this;
  }
}

class PastaFalsa {
  constructor(caminho) { this.caminho = caminho; fs.mkdirSync(caminho, { recursive: true }); }
  getId() { return idDe(this.caminho); }
  getUrl() { return 'file:///' + this.caminho.replace(/\\/g, '/'); }
  isTrashed() { return !fs.existsSync(this.caminho); }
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
  if (p.multipart) {
    body = new FormData();
    for (const [k, v] of Object.entries(p.multipart)) {
      if (v && v.b64 != null) body.append(k, new Blob([Buffer.from(v.b64, 'base64')], { type: v.tipo }), v.nome);
      else body.append(k, String(v));
    }
  }
  const r = await fetch(p.url, { method: p.metodo, headers: p.cabecalhos, body });
  process.stdout.write(JSON.stringify({ codigo: r.status, texto: await r.text() }));
})().catch((e) => { process.stdout.write(JSON.stringify({ codigo: 599, texto: String(e) })); });
`;

function respostaFalsa(codigo, obj) {
  return { getResponseCode: () => codigo, getContentText: () => JSON.stringify(obj) };
}

const UrlFetchApp = {
  fetch(url, o) {
    if (url.startsWith(urlEnvio + '?')) return envioPeloUrlFetch(url, o);
    const cabecalhos = Object.assign({}, o.headers || {});
    if (o.contentType) cabecalhos['Content-Type'] = o.contentType;
    const pedido = { url, metodo: (o.method || 'get').toUpperCase(), cabecalhos };
    if (typeof o.payload === 'string') pedido.corpo = o.payload;
    else if (o.payload) {
      pedido.multipart = {};
      for (const [k, v] of Object.entries(o.payload)) {
        pedido.multipart[k] = v instanceof BlobFalso ? { b64: v.getBytes().toString('base64'), tipo: v.getContentType(), nome: v.getName() } : v;
      }
    }
    pedidosFeitos.push({ url, cabecalhos: Object.keys(cabecalhos), corpo: pedido.corpo ? JSON.parse(pedido.corpo) : null, multipart: pedido.multipart ? Object.keys(pedido.multipart) : null });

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
    const saida = execFileSync(process.execPath, ['-e', FILHO], { input: JSON.stringify(pedido), maxBuffer: 64 * 1024 * 1024 });
    const r = JSON.parse(String(saida));
    return { getResponseCode: () => r.codigo, getContentText: () => r.texto };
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
  ok(r.versao === 4, 'ponte na versão 4 (fotos, especial e apagar do Drive)');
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

  if (audioDitado || groqFalso) {
    const b64 = audioDitado ? fs.readFileSync(audioDitado).toString('base64') : Buffer.from('ditado falso').toString('base64');
    r = chamar({ acao: 'transcrever', senha: SENHA, audio: b64, mime: 'audio/webm;codecs=opus' });
    ok(r.ok && r.texto.length > 5, 'transcrever o ditado (Whisper)', r.erro || `"${r.texto}"`);
  }
  console.log(falhas ? `\n${falhas} teste(s) falharam.` : '\nTodos os testes passaram.');
  process.exitCode = falhas ? 1 : 0;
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
