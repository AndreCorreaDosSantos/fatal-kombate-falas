// Baixa para o PC o que o app de falas mandou para o Drive (áudios, o resumo das falas e as fotos), cria a
// pasta de cada personagem e põe as falas no formato do jogo. Usa a mesma ponte (Apps Script) do app,
// versão 5 ou mais nova (ações "listar" e "baixar").
//
//   node ferramentas/baixar_do_drive.mjs --destino <pasta dos personagens> --pasta <pasta de controle>
//        [--vozes <pasta das vozes do jogo>] [--perguntar] [--ffmpeg <ffmpeg>] [--apagar <arquivo>,<arquivo>...]
//
// <destino>/<Personagem>/falas do celular/   os áudios como o celular gravou e o <slug>_falas.txt
// <destino>/<Personagem>/fotos do celular/   as fotos (frente, esquerda, direita e trás), do tamanho original
// .../antigas/                                o que foi regravado, tirado de novo ou apagado no celular: nada é apagado
//                                             (só o resumo <slug>_falas.txt é trocado pelo novo)
// <vozes>/<slug>_<momento>_<n>.ogg            cada áudio no formato do jogo (o mesmo tratamento do levar_para_o_jogo.sh)
// <pasta>/ponte.env                          PONTE_LINK e PONTE_SENHA, os mesmos dos Ajustes do app (fica só no PC)
// <pasta>/estado.json                        o que já foi baixado (id do Drive, tamanho, data)
// <pasta>/registro.txt                       o que aconteceu em cada vez
//
// --perguntar  sem o ponte.env (ou com a senha errada), pergunta o link e a senha e grava; para rodar à mão.
// --agendado   para a tarefa agendada do Windows (de 15 em 15 min): sem o ponte.env não faz nada, não escreve
//              "nada novo" e não repete no registro o mesmo aviso de erro da vez anterior.
// --apagar     antes de baixar, põe estes áudios (pelo nome, como tata_inicio_1.webm) na lixeira do Drive (dá para
//              recuperar por 30 dias); em seguida a cópia do PC e a fala do jogo vão para "antigas", como uma fala
//              apagada no celular. Para a fala que saiu da lista do app pelo ✕ e não mostra mais o 🗑.
// Sem internet ou com a ponte fora do ar, não muda nada e tenta de novo na próxima vez.
// A senha nunca é impressa.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const opcao = (nome) => { const i = args.indexOf(nome); return i >= 0 ? (args[i + 1] || '') : null; };
const tem = (nome) => args.includes(nome);

const DESTINO = opcao('--destino');
const PASTA = opcao('--pasta');
const VOZES = opcao('--vozes');
const FFMPEG = opcao('--ffmpeg') || 'ffmpeg';
const PERGUNTAR = tem('--perguntar') && process.stdin.isTTY;
const AGENDADO = tem('--agendado');
const APAGAR = (opcao('--apagar') || '').split(',').map((s) => s.trim()).filter(Boolean);
if (!DESTINO || !PASTA) {
  console.log('uso: node ferramentas/baixar_do_drive.mjs --destino <pasta dos personagens> --pasta <pasta de controle> [--vozes <vozes do jogo>] [--perguntar]');
  process.exit(2);
}

const MOMENTOS = ['inicio', 'acerta', 'especial', 'apanha', 'arremessado', 'vitoria', 'derrota'];
const AUDIO = new RegExp(`^([a-z0-9_]+_(${MOMENTOS.join('|')})(_[0-9]+)?)\\.(webm|ogg|m4a|mp4|wav|mp3)$`);
const SUB_FALAS = 'falas do celular';
const SUB_FOTOS = 'fotos do celular';
const ANTIGAS = 'antigas';
const CONFIG = path.join(PASTA, 'ponte.env');
const ESTADO = path.join(PASTA, 'estado.json');
const REGISTRO = path.join(PASTA, 'registro.txt');
const TRAVA = path.join(PASTA, 'baixando.trava');
const CORTE = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.04,areverse,'
  + 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,afade=t=in:d=0.03,areverse,afade=t=in:d=0.01';

fs.mkdirSync(PASTA, { recursive: true });

// ------------------------------------------------------------------ registro

function agora() {
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}

function ultimaLinha() {
  try {
    const t = fs.readFileSync(REGISTRO, 'utf8').trimEnd();
    return t.slice(t.lastIndexOf('\n') + 1).replace(/^\S+ \S+\s+/, '');
  } catch (x) { return ''; }
}

// Avisos que se repetem a cada vez (sem internet, ponte velha...): na tarefa agendada, só quando muda.
function avisar(msg) {
  if (AGENDADO && ultimaLinha() === msg) return;
  registrar(msg);
}

function registrar(msg) {
  console.log(msg);
  try {
    if (fs.existsSync(REGISTRO) && fs.statSync(REGISTRO).size > 512 * 1024) {
      const resto = fs.readFileSync(REGISTRO, 'utf8').slice(-256 * 1024);
      fs.writeFileSync(REGISTRO, resto.slice(resto.indexOf('\n') + 1));
    }
    fs.appendFileSync(REGISTRO, `${agora()}  ${msg}\n`);
  } catch (x) { /* sem registro, segue */ }
}

// ------------------------------------------------------------------ link e senha da ponte

function lerConfig() {
  const c = {};
  if (!fs.existsSync(CONFIG)) return c;
  for (const linha of fs.readFileSync(CONFIG, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*(PONTE_LINK|PONTE_SENHA)\s*=(.*)$/);
    if (m) c[m[1]] = m[2].trim();
  }
  return c;
}

function perguntar(texto, esconder) {
  return new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let mudo = false;
    rl._writeToOutput = (s) => { rl.output.write(mudo ? (s.includes('\n') || s.includes('\r') ? '' : '*') : s); };
    rl.question(texto, (r) => { rl.close(); if (esconder) process.stdout.write('\n'); resolver(r.trim()); });
    mudo = !!esconder;
  });
}

async function pedirConfig(motivo) {
  console.log('');
  console.log(motivo);
  console.log('Use o mesmo link e a mesma senha dos Ajustes (⚙) do app de falas no celular.');
  let link = '';
  while (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(link) && !/^http:\/\/127\.0\.0\.1:\d+\/exec$/.test(link)) {
    link = await perguntar('Link da ponte (termina em /exec): ');
    if (!link) process.exit(1);
  }
  const senha = await perguntar('Senha da ponte: ', true);
  if (!senha) process.exit(1);
  fs.writeFileSync(CONFIG, `PONTE_LINK=${link}\nPONTE_SENHA=${senha}\n`);
  console.log(`Guardei em ${CONFIG} (só neste PC).`);
  return { PONTE_LINK: link, PONTE_SENHA: senha };
}

// ------------------------------------------------------------------ ponte

class ErroDaPonte extends Error {}

let config = lerConfig();

async function ponte(pedido) {
  let ultimo;
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    let r, texto;
    try {
      r = await fetch(config.PONTE_LINK, {
        method: 'POST',
        body: JSON.stringify(Object.assign({ senha: config.PONTE_SENHA }, pedido)),
        redirect: 'follow',
        signal: AbortSignal.timeout(180000),
      });
      texto = await r.text();
    } catch (x) {
      ultimo = new Error('Sem resposta da ponte (internet?): ' + ((x && x.cause && x.cause.code) || (x && x.name) || x));
      await new Promise((ok) => setTimeout(ok, 3000 * tentativa));
      continue;
    }
    let j;
    try { j = JSON.parse(texto); } catch (x) {
      ultimo = new Error(`A ponte respondeu ${r.status} sem os dados (link certo?).`);
      if (r.status >= 500 || r.status === 429) { await new Promise((ok) => setTimeout(ok, 3000 * tentativa)); continue; }
      throw ultimo;
    }
    if (!j.ok) throw new ErroDaPonte(String(j.erro || 'erro da ponte'));
    return j;
  }
  throw ultimo;
}

// ------------------------------------------------------------------ arquivos no PC

function nomeDePasta(nome) {
  const n = String(nome || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim();
  return !n || /^\.+$/.test(n) ? 'sem nome' : n;
}

const nomeDeArquivoOk = (nome) => /^[A-Za-z0-9_.-]+$/.test(nome) && !nome.startsWith('.') && nome.length < 120;

function relativo(c) {
  return path.relative(path.dirname(DESTINO), c).replace(/\\/g, '/');
}

// Tira um arquivo do caminho sem apagar: vai para a pasta "antigas" (com a data na frente).
function guardar(arquivo, pastaAntigas) {
  if (!fs.existsSync(arquivo)) return;
  fs.mkdirSync(pastaAntigas, { recursive: true });
  const marca = agora().replace(/[: ]/g, (c) => (c === ' ' ? '_' : '')).slice(0, 15);
  let destino = path.join(pastaAntigas, `${marca}_${path.basename(arquivo)}`);
  for (let n = 2; fs.existsSync(destino); n++) destino = path.join(pastaAntigas, `${marca}_${n}_${path.basename(arquivo)}`);
  fs.renameSync(arquivo, destino);
  return destino;
}

function lerEstado() {
  try {
    const e = JSON.parse(fs.readFileSync(ESTADO, 'utf8'));
    if (e && typeof e.arquivos === 'object') return e;
  } catch (x) { /* primeira vez */ }
  return { arquivos: {} };
}

let estado = lerEstado();
function salvarEstado() {
  fs.writeFileSync(ESTADO + '.parcial', JSON.stringify(estado, null, 1));
  fs.renameSync(ESTADO + '.parcial', ESTADO);
}

async function baixarArquivo(a, local) {
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const parcial = local + '.parcial';
  const fd = fs.openSync(parcial, 'w');
  let certo = false;
  try {
    let inicio = 0;
    while (inicio < a.tamanho) {
      const r = await ponte({ acao: 'baixar', id: a.id, inicio });
      if (r.sumiu) throw new Error('saiu do Drive enquanto baixava');
      const b = Buffer.from(r.dados || '', 'base64');
      if (!b.length || r.inicio !== inicio) throw new Error('pedaço errado do Drive');
      fs.writeSync(fd, b, 0, b.length, inicio);
      inicio += b.length;
      if (a.tamanho > 8 * 1024 * 1024) console.log(`   ${a.nome}: ${Math.round((100 * inicio) / a.tamanho)}%`);
    }
    certo = true;
  } finally {
    fs.closeSync(fd);
    if (!certo) fs.rmSync(parcial, { force: true });
  }
  if (fs.statSync(parcial).size !== a.tamanho) {
    fs.rmSync(parcial, { force: true });
    throw new Error('o arquivo chegou com outro tamanho');
  }
  fs.renameSync(parcial, local);
}

// O mesmo tratamento do levar_para_o_jogo.sh: mono 48 kHz, sem silêncio nas pontas, fades, -16 LUFS, Vorbis q6.
function converter(entrada, saida) {
  const medir = spawnSync(FFMPEG, ['-nostdin', '-hide_banner', '-i', entrada, '-ac', '1', '-ar', '48000', '-af', CORTE + ',ebur128', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (medir.error) throw new Error('não achei o ffmpeg (' + medir.error.code + ')');
  const linhas = String(medir.stderr || '').split(/\r?\n/).filter((l) => /^\s+I:/.test(l));
  const m = linhas.length ? /I:\s+(-?[0-9.]+|-inf)/.exec(linhas[linhas.length - 1]) : null;
  const I = m ? Number(m[1]) : NaN;
  if (!Number.isFinite(I) || I <= -70) return { semSom: true };
  const ganho = (-16 - I).toFixed(2);
  const parcial = saida + '.parcial';
  const r = spawnSync(FFMPEG, ['-nostdin', '-y', '-v', 'error', '-i', entrada, '-ac', '1', '-ar', '48000',
    '-af', `${CORTE},volume=${ganho}dB,alimiter=limit=0.89:attack=2:release=50:level=disabled`,
    '-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg', parcial], { encoding: 'utf8' });
  if (r.status !== 0) {
    fs.rmSync(parcial, { force: true });
    throw new Error('o ffmpeg não converteu: ' + String(r.stderr || '').trim().slice(0, 200));
  }
  fs.renameSync(parcial, saida);
  return { I, ganho };
}

// ------------------------------------------------------------------ a vez

function travar() {
  try {
    const t = JSON.parse(fs.readFileSync(TRAVA, 'utf8'));
    let vivo = false;
    try { process.kill(t.pid, 0); vivo = true; } catch (x) { /* acabou */ }
    if (vivo && Date.now() - t.quando < 30 * 60 * 1000) return false;
  } catch (x) { /* sem trava */ }
  fs.writeFileSync(TRAVA, JSON.stringify({ pid: process.pid, quando: Date.now() }));
  return true;
}

async function listar() {
  for (let vez = 1; ; vez++) {
    if (!config.PONTE_LINK || !config.PONTE_SENHA) {
      if (!PERGUNTAR) {
        if (!AGENDADO) registrar(`Falta o link e a senha da ponte: rode "Baixar do celular.cmd" uma vez (ou ponha em ${CONFIG}).`);
        return null;
      }
      config = await pedirConfig('Primeira vez: falta o link da ponte e a senha.');
    }
    try {
      return await ponte({ acao: 'listar' });
    } catch (x) {
      const msg = String(x.message || x);
      if (x instanceof ErroDaPonte && /Ação desconhecida/.test(msg)) {
        avisar('A ponte do Google está desatualizada: cole o Codigo.gs novo (versão 5) no Apps Script e faça Gerenciar implantações > Nova versão.');
        return null;
      }
      if (PERGUNTAR && vez < 4 && (/Senha errada/.test(msg) || /sem os dados/.test(msg))) {
        config = await pedirConfig(/Senha/.test(msg) ? 'A ponte disse: senha errada.' : 'Esse link não respondeu como a ponte.');
        continue;
      }
      avisar('Não deu para falar com a ponte: ' + msg + ' (tento de novo na próxima vez)');
      return null;
    }
  }
}

// --apagar: cada áudio vai para a lixeira do Drive pela ação "apagar" da ponte (versão 4 ou mais nova) e sai da
// lista desta vez, para o resto guardar a cópia do PC e a fala do jogo em "antigas" (pedido do usuário em
// 14/12/2026, sobre duas falas do Tata tiradas da lista no celular, que não mostravam mais o 🗑: "não consigo e
// tem que apagar essa tbm").
async function apagarDoDrive(lista) {
  const nomeCerto = new RegExp(`^([a-z0-9_]+)_(${MOMENTOS.join('|')})_[0-9]+\\.(webm|ogg|m4a|mp4|wav|mp3)$`);
  for (const nome of APAGAR) {
    const m = nomeCerto.exec(nome);
    const p = m && (lista.personagens || []).find((x) => (x.arquivos || []).some((a) => !a.sub && a.nome === nome));
    if (!p) { registrar(`--apagar: não achei ${nome} no Drive (nada mudou).`); continue; }
    try {
      const r = await ponte({ acao: 'apagar', tipo: 'audio', slug: m[1], arquivo: nome, personagem: p.nome });
      if (!r.apagados) { registrar(`--apagar: a ponte não achou ${p.nome}/${nome} (nada mudou).`); continue; }
      p.arquivos = p.arquivos.filter((a) => a.sub || a.nome !== nome);
      registrar(`Pus na lixeira do Drive (dá para recuperar por 30 dias): ${p.nome}/${nome}`);
    } catch (x) {
      avisar(`--apagar: não deu para apagar ${p.nome}/${nome}: ${x.message || x}`);
    }
  }
}

async function principal() {
  if (!travar()) {
    if (!AGENDADO) registrar('Já está baixando em outra janela; esta parou.');
    return;
  }
  try {
    const lista = await listar();
    if (!lista) return;
    if (APAGAR.length) await apagarDoDrive(lista);
    const personagens = Array.isArray(lista.personagens) ? lista.personagens : [];
    if (!personagens.length && Object.keys(estado.arquivos).length) {
      registrar('A pasta "Fatal Kombate - Falas" do Drive veio vazia: não mexi em nada no PC (outra conta ou pasta nova?).');
      return;
    }
    const vistos = new Set();
    const idsNoDrive = new Set(personagens.flatMap((p) => (p.arquivos || []).map((a) => a.id)));
    const resumo = [];
    let erros = 0;
    for (const p of personagens) {
      const pastaP = path.join(DESTINO, nomeDePasta(p.nome));
      if (!fs.existsSync(pastaP)) {
        fs.mkdirSync(pastaP, { recursive: true });
        registrar(`Pasta nova do personagem: ${relativo(pastaP)}`);
      }
      // O Drive aceita dois arquivos com o mesmo nome: fica o mais novo.
      const porNome = new Map();
      for (const a of p.arquivos || []) {
        if (!nomeDeArquivoOk(a.nome)) { registrar(`Pulei (nome estranho): ${p.nome}/${a.nome}`); continue; }
        const chave = (a.sub || '') + '/' + a.nome.toLowerCase();
        const v = porNome.get(chave);
        if (!v || a.modificado > v.modificado) porNome.set(chave, a);
      }
      const conta = { audios: 0, fotos: 0, outros: 0, jogo: 0 };
      for (const a of porNome.values()) {
        vistos.add(a.id);
        const foto = a.sub === 'Fotos';
        const pastaSub = path.join(pastaP, foto ? SUB_FOTOS : SUB_FALAS);
        const antigas = path.join(pastaSub, ANTIGAS);
        const local = path.join(pastaSub, a.nome);
        const e = estado.arquivos[a.id];
        const igual = e && e.local === local && e.tamanho === a.tamanho && e.modificado === a.modificado
          && fs.existsSync(local) && fs.statSync(local).size === a.tamanho;
        let novo = false;
        if (!igual) {
          try {
            // Outro arquivo com esse nome (regravou a fala ou tirou a foto de novo): o velho vai para "antigas".
            for (const [id2, e2] of Object.entries(estado.arquivos)) {
              if (id2 === a.id || e2.local !== local) continue;
              if (e2.ogg) guardar(e2.ogg, antigas);
              delete estado.arquivos[id2];
            }
            // O resumo das falas (<slug>_falas.txt) muda a cada fala gravada: esse só é trocado, sem guardar o velho.
            if (fs.existsSync(local) && !a.nome.endsWith('_falas.txt')) guardar(local, antigas);
            await baixarArquivo(a, local);
            // A fala mudou: o .ogg velho vai para "antigas" e é refeito. (Pasta do personagem com outro nome no
            // Drive: o arquivo é o mesmo, o .ogg continua dele.)
            if (e && e.local === local && e.ogg) guardar(e.ogg, antigas);
            estado.arquivos[a.id] = { personagem: p.nome, local, tamanho: a.tamanho, modificado: a.modificado };
            if (e && e.local !== local && e.ogg) estado.arquivos[a.id].ogg = e.ogg;
            salvarEstado();
            novo = true;
            if (foto) conta.fotos++;
            else if (AUDIO.test(a.nome)) conta.audios++;
            else conta.outros++;
          } catch (x) {
            erros++;
            registrar(`Não baixei ${p.nome}/${a.nome}: ${x.message || x}`);
            continue;
          }
        }
        // A fala no formato do jogo.
        const m = !foto && VOZES ? AUDIO.exec(a.nome) : null;
        if (!m) continue;
        const reg = estado.arquivos[a.id];
        const ogg = path.join(VOZES, m[1] + '.ogg');
        if (!novo && (reg.semSom || (reg.ogg === ogg && fs.existsSync(ogg)))) continue;
        // Tirou a fala do jogo à mão (apagou o .ogg): não volta.
        if (!novo && reg.ogg === ogg && !fs.existsSync(ogg)) continue;
        if (fs.existsSync(ogg) && reg.ogg !== ogg) {
          // A fala mudou de formato no Drive (ex.: o .webm virou o .mp3 da voz da IA): o .ogg é do arquivo velho,
          // que saiu do Drive. Esse .ogg vai para "antigas" e o do arquivo novo entra no lugar, na mesma vez.
          const velho = Object.entries(estado.arquivos).find(([id2, e2]) => e2 !== reg && e2.ogg === ogg);
          if (velho && !idsNoDrive.has(velho[0])) {
            guardar(ogg, path.join(path.dirname(velho[1].local), ANTIGAS));
            delete velho[1].ogg;
            salvarEstado();
          } else {
            if (!reg.avisado) registrar(`O jogo já tem ${path.basename(ogg)} (feito fora do app ou por outro personagem): deixei o do jogo e não converti ${p.nome}/${a.nome}.`);
            reg.avisado = true;
            salvarEstado();
            continue;
          }
        }
        for (const e2 of Object.values(estado.arquivos)) if (e2 !== reg && e2.ogg === ogg) delete e2.ogg;
        try {
          const r = converter(local, ogg);
          if (r.semSom) {
            reg.semSom = true;
            registrar(`Sem som, não foi para o jogo: ${p.nome}/${a.nome}`);
          } else {
            reg.ogg = ogg;
            delete reg.semSom;
            conta.jogo++;
          }
          salvarEstado();
        } catch (x) {
          erros++;
          registrar(`Não converti ${p.nome}/${a.nome}: ${x.message || x}`);
        }
      }
      const partes = [];
      if (conta.audios) partes.push(`${conta.audios} áudio(s)`);
      if (conta.fotos) partes.push(`${conta.fotos} foto(s)`);
      if (conta.outros) partes.push(`${conta.outros} outro(s)`);
      if (partes.length || conta.jogo) resumo.push(`${p.nome}: ${partes.length ? partes.join(', ') + ' baixado(s)' : 'nada novo baixado'}${conta.jogo ? `, ${conta.jogo} fala(s) no jogo` : ''}`);
    }
    // Saiu do Drive (apagado no celular): a cópia do PC e a fala do jogo vão para "antigas".
    let guardados = 0;
    for (const [id, e] of Object.entries(estado.arquivos)) {
      if (vistos.has(id)) continue;
      const antigas = path.join(path.dirname(e.local), ANTIGAS);
      if (guardar(e.local, antigas)) guardados++;
      if (e.ogg) guardar(e.ogg, antigas);
      delete estado.arquivos[id];
      registrar(`Apagado no celular, guardei em ${relativo(antigas)}: ${path.basename(e.local)}`);
    }
    salvarEstado();
    if (resumo.length) for (const linha of resumo) registrar(linha);
    if (!resumo.length && !guardados && !AGENDADO) registrar(`Nada novo no Drive (${personagens.length} personagem(ns)).`);
    if (erros) registrar(`${erros} arquivo(s) deram erro; tento de novo na próxima vez.`);
  } finally {
    fs.rmSync(TRAVA, { force: true });
  }
}

await principal();
