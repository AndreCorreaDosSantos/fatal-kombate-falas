// Roda a ponte (ponte/Codigo.gs) no PC, imitando o Apps Script, para testar o app sem publicar nada.
//
//   node teste/ponte-local.mjs [--grok-falso] [--claude-falso] [--groq-falso] [--env <arquivo .env>]
//                              [--drive <pasta>] [--servir] [--testar [audio-de-ditado.webm]]
//
// --grok-falso / --claude-falso   respostas falsas no lugar do Grok (xAI) / Claude (gerar falas)
// --groq-falso                    resposta falsa no lugar do Groq (ditado)
// --env      lê chaves de verdade de um .env (XAI_API_KEY, ANTHROPIC_API_KEY, API_KEY_GROQ...): Grok e Claude GASTAM crédito
// --servir   abre o app em http://127.0.0.1:8786 e a ponte em http://127.0.0.1:8787/exec (senha "teste123")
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

class ArquivoFalso {
  constructor(caminho) { this.caminho = caminho; }
  getName() { return path.basename(this.caminho); }
  getUrl() { return 'file:///' + this.caminho.replace(/\\/g, '/'); }
  setDescription(d) { descricoes.set(this.caminho, d); return this; }
  setContent(t) { fs.writeFileSync(this.caminho, t); return this; }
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
    const c = path.join(this.caminho, n);
    return iterador(fs.existsSync(c) && fs.statSync(c).isFile() ? [new ArquivoFalso(c)] : []);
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
};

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
      for (const m of ['inicio', 'acerta', 'apanha', 'arremessado', 'vitoria', 'derrota']) {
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
  PropertiesService, Utilities, DriveApp, UrlFetchApp,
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
  r = chamar({ acao: 'xyz', senha: SENHA });
  ok(!r.ok, 'ação desconhecida dá erro');
  r = chamar({ acao: 'gerar', senha: SENHA, nome: 'Tata', historia: '' });
  ok(!r.ok && /história/.test(r.erro), 'gerar sem história dá erro');

  const historia = 'O Tata é mecânico, vive sujo de graxa, torce pro Vasco e sofre, bebe Brahma e pinga de alambique no bar do Martins, fala "é nóis" toda hora e jura que já foi pegador.';
  const todos = ['inicio', 'acerta', 'apanha', 'arremessado', 'vitoria', 'derrota'];
  if (propriedades.has('XAI_KEY')) {
    const t0 = Date.now();
    r = chamar({ acao: 'gerar', senha: SENHA, ia: 'grok', nome: 'Tata', historia, quantas: 4 });
    ok(r.ok && r.ia === 'grok' && todos.every((m) => Array.isArray(r.falas[m]) && r.falas[m].length >= 3), 'gerar pelo Grok traz os 6 momentos', `${((Date.now() - t0) / 1000).toFixed(1)} s ${r.modelo || ''} ${r.erro || ''}`);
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

function servir() {
  if (!fs.existsSync(DRIVE)) { fs.mkdirSync(DRIVE, { recursive: true }); fs.writeFileSync(MARCA, ''); }
  http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let arq = path.normalize(path.join(APP, decodeURIComponent(url.pathname)));
    if (!arq.startsWith(APP)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(arq) && fs.statSync(arq).isDirectory()) arq = path.join(arq, 'index.html');
    if (!fs.existsSync(arq)) { res.writeHead(404).end('não achei'); return; }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(arq).pipe(res);
  }).listen(8786, '127.0.0.1');

  http.createServer((req, res) => {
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
  }).listen(8787, '127.0.0.1');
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
