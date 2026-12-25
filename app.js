'use strict';

// Fatal Kombate - Falas: monta as falas de um lutador novo com a IA e grava cada uma no celular.
// Tudo que é segredo (chaves das IAs) e o Google Drive ficam na "ponte" (ponte/Codigo.gs, Apps Script).
// Pelo link de convite (#ponte=<link>&convite=<código>) o app vira o "modo convite": a própria pessoa grava as
// falas e tira as fotos de UM personagem, sem a senha e sem ver o resto.

const MOMENTOS = [
  { id: 'inicio', nome: 'Início', quando: 'Apresentação, quando ele entra na luta', dica: 'até uns 5 s' },
  { id: 'acerta', nome: 'Acerta', quando: 'Quando acerta um golpe forte (tapão, agarrão, especial)', dica: 'curtinha, 1–2 s' },
  { id: 'especial', nome: 'Especial', quando: 'Quando solta o golpe especial (grito de guerra, o nome do golpe)', dica: 'até uns 2 s' },
  { id: 'apanha', nome: 'Apanha', quando: 'Quando apanha', dica: 'grito ou xingamento curto' },
  { id: 'arremessado', nome: 'Arremessado', quando: 'Pego pelo pé e jogado longe', dica: 'até uns 3 s' },
  { id: 'vitoria', nome: 'Vitória', quando: 'Quando ganha a luta', dica: 'até uns 5 s' },
  { id: 'derrota', nome: 'Derrota', quando: 'Quando perde a luta', dica: 'até uns 5 s' },
];
// Fotos do lutador para o modelo 3D (Tripo/Meshy fazem o boneco com frente, esquerda, trás e direita).
const ANGULOS = [
  { id: 'frente', nome: 'Frente', dica: 'De frente para a câmera, braços um pouco abertos' },
  { id: 'esquerda', nome: 'Esquerda', dica: 'De lado, com o ombro ESQUERDO dele virado para a câmera' },
  { id: 'direita', nome: 'Direita', dica: 'De lado, com o ombro DIREITO dele virado para a câmera' },
  { id: 'tras', nome: 'Trás', dica: 'De costas para a câmera' },
];
const PEDACO_FOTO = 4 * 1024 * 1024; // pedaço que vai pela ponte quando o envio direto ao Drive não dá
const VERSAO_PONTE = 7; // a ponte com o convite, a voz da ElevenLabs e a cópia dos personagens
const CHAVE = 'fk-falas-v1';
const MODO = 'fk-falas-modo'; // '' = app do dono; 'convite:<código>' = aberto pelo link de convite
const PASTA_RAIZ = 'Fatal Kombate - Falas';
const ESPERA = ['Chamando o garçom…', 'Servindo a 1ª dose…', 'Enchendo o copinho…', 'Pedindo a saideira…', 'VIRA! VIRA! VIRA!'];
const DITADO_MAX_S = 180;
const FALA_MAX_S = 30;

const $ = (id) => document.getElementById(id);

// Link de convite: o app passa para o modo convite. O que é do dono (personagens, senha) fica guardado à parte e
// volta com "Sair do convite" (⚙). Cada convite guarda o seu estado (CHAVE-convite-<código>).
let linkDeConviteRuim = false;
function lerLinkDeConvite() {
  if (!/(^#|&)convite=/.test(location.hash)) {
    // Link de configuração do dono (#ponte=..&senha=..): volta ao app do dono.
    if (/(^#|&)senha=/.test(location.hash)) { try { localStorage.removeItem(MODO); } catch (x) { /* sem localStorage */ } }
    return;
  }
  const q = new URLSearchParams(location.hash.slice(1));
  const codigo = (q.get('convite') || '').trim().toLowerCase();
  const url = (q.get('ponte') || '').trim();
  history.replaceState(null, '', location.pathname + location.search);
  if (!/^[a-f0-9]{32}$/.test(codigo) || !/^https?:\/\/\S+$/.test(url)) { linkDeConviteRuim = true; return; }
  try {
    localStorage.setItem(MODO, 'convite:' + codigo);
    const k = `${CHAVE}-convite-${codigo}`;
    let e = {};
    try { e = JSON.parse(localStorage.getItem(k)) || {}; } catch (x) { e = {}; }
    e.ajustes = Object.assign(e.ajustes || {}, { ponte: url });
    localStorage.setItem(k, JSON.stringify(e));
  } catch (x) { linkDeConviteRuim = true; }
}
lerLinkDeConvite();
const convidado = (() => {
  try {
    const m = /^convite:([a-f0-9]{32})$/.exec(localStorage.getItem(MODO) || '');
    return m ? m[1] : '';
  } catch (x) { return ''; }
})();
const CHAVE_ESTADO = convidado ? `${CHAVE}-convite-${convidado}` : CHAVE;
document.documentElement.classList.toggle('convidado', !!convidado);

const VERSAO_APP = 17; // igual ao número do CACHE em sw.js
let estado = carregar();
let ocupado = false;
let ditado = null;
let tocando = null;
let instalar = null;

// ------------------------------------------------------------------ estado guardado no celular

function carregar() {
  let e = {};
  try { e = JSON.parse(localStorage.getItem(CHAVE_ESTADO)) || {}; } catch (x) { e = {}; }
  e.ajustes = Object.assign({
    ponte: '', senha: '', ia: 'grok', modeloGrok: 'grok-4.7', esforco: 'low', quantas: 4, filtro: true,
    modeloVoz: 'eleven_v4', estabilidade: 0.5,
  }, e.ajustes || {});
  if (e.ajustes.ia !== 'claude') e.ajustes.ia = 'grok'; // a primeira versão usava o Groq para gerar
  delete e.ajustes.modeloGroq;
  e.personagens = e.personagens || {};
  if (convidado) {
    // No convite há um personagem só, o do convite (o nome e as falas vêm da ponte).
    const pid = 'cv' + convidado;
    for (const id of Object.keys(e.personagens)) if (id !== pid) delete e.personagens[id];
    if (!e.personagens[pid]) e.personagens[pid] = { id: pid, nome: '', slug: '', historia: '', extra: '', falas: {}, contador: {}, fotos: {}, pasta: '' };
    e.atual = pid;
  }
  for (const p of Object.values(e.personagens)) p.fotos = p.fotos || {};
  if (!convidado) e.copiasApagar = e.copiasApagar || {}; // apagados aqui que a ponte ainda não sabe
  if (!e.atual || !e.personagens[e.atual]) {
    const ids = Object.keys(e.personagens);
    e.atual = ids.length ? ids[0] : novoPersonagem(e).id;
  }
  return e;
}

let esperaGuardar = 0;
function guardar(jaJa) {
  clearTimeout(esperaGuardar);
  const f = () => localStorage.setItem(CHAVE_ESTADO, JSON.stringify(estado));
  if (jaJa) f(); else esperaGuardar = setTimeout(f, 300);
  if (!convidado) {
    vigiarConvites();
    vigiarCopias();
  }
}

function novoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function novoPersonagem(e) {
  const p = { id: novoId(), nome: '', slug: '', historia: '', extra: '', falas: {}, contador: {}, fotos: {}, pasta: '' };
  e.personagens[p.id] = p;
  e.atual = p.id;
  return p;
}

const atual = () => estado.personagens[estado.atual];
// Já tem áudio gravado, foto ou convite: o nome dos arquivos (slug) não muda mais.
const temGravacao = (p) => !!p.convite || MOMENTOS.some((m) => (p.falas[m.id] || []).some((f) => f.n))
  || Object.values(p.fotos || {}).some((f) => f.arquivo);
const chaveFoto = (pid, angulo) => `foto:${pid}:${angulo}`;
// O áudio da fala no IndexedDB. No convite vai com o código na frente: o dono abrindo o próprio link no celular
// dele não mistura com os áudios dele (a fala tem o mesmo id nos dois).
const chaveDaFala = (f) => (convidado ? `cv:${convidado}:${f.id}` : f.id);

function paraSlug(nome) {
  return nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function acharFala(p, id) {
  for (const m of MOMENTOS) {
    const lista = p.falas[m.id] || [];
    const i = lista.findIndex((f) => f.id === id);
    if (i >= 0) return { m: m.id, f: lista[i], lista, i };
  }
  return null;
}

// ------------------------------------------------------------------ áudios guardados no celular (IndexedDB)

let bancoAberto = null;
function banco() {
  if (!bancoAberto) {
    bancoAberto = new Promise((ok, falha) => {
      const r = indexedDB.open('fk-falas', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('audios');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => falha(r.error);
    });
  }
  return bancoAberto;
}

async function mexerAudio(modo, fazer) {
  const db = await banco();
  return new Promise((ok, falha) => {
    const t = db.transaction('audios', modo);
    const r = fazer(t.objectStore('audios'));
    t.oncomplete = () => ok(r && r.result);
    t.onerror = () => falha(t.error);
  });
}
// Os áudios e as fotos ficam guardados no celular mesmo depois de irem para o Drive: dá para ouvir e ver sem
// internet. `noCelular` sabe quais estão aqui, para cada fala e foto dizer se está no celular ou só no Drive.
const noCelular = new Set();
const guardarAudio = (id, dados) => mexerAudio('readwrite', (s) => s.put(dados, id)).then((r) => { noCelular.add(id); return r; });
const lerAudio = (id) => mexerAudio('readonly', (s) => s.get(id));
const apagarAudio = (id) => mexerAudio('readwrite', (s) => s.delete(id)).then((r) => { noCelular.delete(id); return r; });

async function lerQueTemNoCelular() {
  try {
    const chaves = await mexerAudio('readonly', (s) => s.getAllKeys());
    noCelular.clear();
    for (const c of chaves || []) noCelular.add(c);
  } catch (x) { /* sem IndexedDB: as falas só não mostram a marca */ }
}

function base64(blob) {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => falha(r.error);
    r.readAsDataURL(blob);
  });
}

// ------------------------------------------------------------------ ponte (Apps Script)

async function ponte(acao, dados, ajustes) {
  const { ponte: url, senha } = ajustes || estado.ajustes;
  if (!url) throw new Error('Ligue a ponte em Ajustes (⚙).');
  const ctl = new AbortController();
  const tempo = setTimeout(() => ctl.abort(), 150000);
  let r;
  let texto;
  try {
    // Corpo em texto puro: o navegador não faz a consulta prévia (CORS), que o Apps Script não atende.
    // No convite vai o código do convite no lugar da senha (a ponte só deixa gravar e mandar fotos).
    const quem = convidado ? { convite: convidado } : { senha };
    r = await fetch(url, { method: 'POST', body: JSON.stringify(Object.assign({ acao }, quem, dados)), signal: ctl.signal });
    texto = await r.text();
  } catch (x) {
    if (x.name === 'AbortError') throw erroDeRede('A internet está fraca: a ponte não respondeu a tempo.');
    if (!navigator.onLine) throw erroDeRede('Sem internet.');
    throw erroDeRede('Sem conexão com a ponte (internet fraca ou caída).');
  } finally {
    clearTimeout(tempo);
  }
  let j;
  try { j = JSON.parse(texto); } catch (x) {
    if (r.status >= 500 || r.status === 429) throw erroDeRede(`O Google não respondeu direito agora (${r.status}).`);
    throw new Error('A ponte respondeu algo estranho (' + r.status + '). Confira o link e a implantação.');
  }
  if (!j.ok) {
    if (/^Ação desconhecida/.test(j.erro || '')) throw new Error(PONTE_VELHA);
    if (convidado && /senha/i.test(j.erro || '')) {
      throw new Error('O app de quem te convidou está desatualizado. Avise a pessoa para atualizar a ponte.');
    }
    const x = new Error(j.erro || 'Erro na ponte.');
    if (j.conviteInvalido) {
      x.conviteInvalido = true;
      if (convidado) conviteCancelado();
    }
    throw x;
  }
  return j;
}

// Erro de internet (caída, fraca ou lenta): o que está guardado no celular continua lá e o app tenta de novo
// sozinho mais tarde. Os outros erros (senha errada, ponte velha…) precisam de alguém mexer.
function erroDeRede(texto) {
  const x = new Error(texto);
  x.rede = true;
  return x;
}

// ------------------------------------------------------------------ reenvio sozinho
// Com internet fraca o celular nem sempre avisa que a internet "voltou". Então, enquanto tiver áudio ou foto
// guardado no celular esperando, o app tenta de novo sozinho, cada vez esperando mais (15 s, 30 s, 1 min…
// até 5 min). Ao voltar a internet, ao abrir o app ou ao voltar para ele, tenta na hora.
let reenvio = 0;
let esperaReenvio = 15000;

function agendarReenvio() {
  if (reenvio) return;
  reenvio = setTimeout(() => { reenvio = 0; enviarTudo(); }, esperaReenvio);
  esperaReenvio = Math.min(esperaReenvio * 2, 300000);
}

function reenviarJa() {
  clearTimeout(reenvio);
  reenvio = 0;
  esperaReenvio = 15000;
  enviarTudo();
}

const PONTE_VELHA = 'A ponte está desatualizada: cole o código novo dela no Apps Script e faça "Nova versão" na implantação.';

// ------------------------------------------------------------------ microfone

function escolherTipo() {
  if (!window.MediaRecorder) return '';
  return ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
    .find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

function extensao(tipo) {
  tipo = String(tipo).toLowerCase();
  if (tipo.includes('webm')) return 'webm';
  if (tipo.includes('ogg')) return 'ogg';
  if (tipo.includes('mp4') || tipo.includes('aac') || tipo.includes('m4a')) return 'm4a';
  if (tipo.includes('wav')) return 'wav';
  if (tipo.includes('mpeg') || tipo.includes('mp3')) return 'mp3';
  return 'webm';
}

function erroMicrofone(x) {
  if (x && (x.name === 'NotAllowedError' || x.name === 'SecurityError')) {
    return 'O microfone está bloqueado para este app. Libere nas permissões do site (cadeado ao lado do endereço).';
  }
  if (x && x.name === 'NotFoundError') return 'Não achei microfone.';
  if (!window.MediaRecorder) return 'Este navegador não grava áudio. Use o Chrome.';
  return 'Não deu para abrir o microfone: ' + ((x && x.message) || x);
}

async function comecarGravacao(aoNivel) {
  if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('Este navegador não grava áudio. Use o Chrome.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: !!estado.ajustes.filtro, channelCount: 1 },
  });
  const tipo = escolherTipo();
  const opcoes = { audioBitsPerSecond: 128000 };
  if (tipo) opcoes.mimeType = tipo;
  const rec = new MediaRecorder(stream, opcoes);
  const pedacos = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) pedacos.push(e.data); };

  let ctx = null;
  let quadro = 0;
  if (aoNivel) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const analisa = ctx.createAnalyser();
      analisa.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analisa);
      const amostras = new Float32Array(analisa.fftSize);
      const passo = () => {
        analisa.getFloatTimeDomainData(amostras);
        let pico = 0;
        for (let i = 0; i < amostras.length; i++) pico = Math.max(pico, Math.abs(amostras[i]));
        aoNivel(pico);
        quadro = requestAnimationFrame(passo);
      };
      passo();
    } catch (x) { ctx = null; }
  }

  const fechar = () => {
    cancelAnimationFrame(quadro);
    stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close().catch(() => {});
  };

  try {
    await new Promise((ok, falha) => {
      rec.onstart = ok;
      rec.onerror = (e) => falha(e.error || e);
      rec.start(250);
    });
  } catch (x) {
    fechar();
    throw x;
  }
  const inicio = performance.now();

  return {
    inicio,
    parar: () => new Promise((ok) => {
      rec.onstop = () => {
        fechar();
        const t = rec.mimeType || tipo || 'audio/webm';
        ok({ blob: new Blob(pedacos, { type: t }), mime: t, duracao: (performance.now() - inicio) / 1000 });
      };
      rec.stop();
    }),
    cancelar: () => {
      rec.onstop = fechar;
      try { rec.stop(); } catch (x) { fechar(); }
    },
  };
}

// ------------------------------------------------------------------ desenhar a tela

function el(tag, attrs, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos) if (f != null) e.append(f);
  return e;
}

function autoAltura(ta) {
  ta.style.height = 'auto';
  ta.style.height = (ta.scrollHeight + 2) + 'px';
}

function desenharTudo() {
  desenharPersonagens();
  desenharCampos();
  desenharIA();
  desenharFotos();
  desenharConvite();
  desenharVoz();
  desenharMomentos();
  desenharRodape();
  desenharBoasVindas();
  $('aviso-ponte').hidden = !!estado.ajustes.ponte;
}

function desenharPersonagens() {
  const sel = $('sel-personagem');
  sel.replaceChildren();
  for (const p of Object.values(estado.personagens)) {
    const o = el('option', { value: p.id }, p.nome || '(sem nome)');
    if (p.id === estado.atual) o.selected = true;
    sel.append(o);
  }
}

function desenharCampos() {
  const p = atual();
  $('nome').value = p.nome;
  $('historia').value = p.historia;
  $('sanfona-historia').open = false; // a história começa sempre fechada (ao abrir o app e ao trocar de personagem)
  momentosAbertos.clear(); // os momentos também
  $('fotos').open = false; // e as fotos
  $('convite').open = false; // o convite
  $('voz').open = false; // e a voz
  $('convite-status').textContent = '';
  $('voz-status').textContent = '';
  desenharResumoHistoria();
  $('extra').value = p.extra || '';
  desenharSlug();
}

function desenharResumoHistoria() {
  const texto = atual().historia.trim();
  const palavras = texto ? texto.split(/\s+/).length : 0;
  const r = $('resumo-historia');
  r.textContent = palavras ? `${palavras} palavra${palavras > 1 ? 's' : ''}` : 'vazia: toque para contar';
  r.classList.toggle('vazia', !palavras);
}

function desenharSlug() {
  const p = atual();
  $('slug').textContent = p.slug
    ? `Arquivos: ${p.slug}_<momento>_1.webm… · Drive: ${PASTA_RAIZ}/${p.nome || p.slug}` +
      (temGravacao(p) ? ' (nome dos arquivos fixo: já tem áudio, foto ou convite)' : '')
    : 'Ponha o nome para ver como os arquivos vão se chamar.';
}

function desenharIA() {
  for (const b of document.querySelectorAll('.ia')) {
    b.setAttribute('aria-checked', String(b.dataset.ia === estado.ajustes.ia));
  }
}

// Cada momento é uma sanfona. Começam todas fechadas (ao abrir o app e ao trocar de personagem); a que você abriu
// fica aberta enquanto mexe nela (gerar, gravar, escrever), mesmo quando a lista é redesenhada.
const momentosAbertos = new Set();

function resumoMomento(p, id) {
  const falas = p.falas[id] || [];
  if (!falas.length) return { texto: 'vazio', vazio: true };
  const plural = (k, um, varios) => `${k} ${k > 1 ? varios : um}`;
  const gravadas = falas.filter((f) => f.n).length;
  const esperando = falas.filter((f) => ['pendente', 'erro', 'enviando'].includes(f.estado)).length;
  return {
    texto: [plural(falas.length, 'fala', 'falas'), gravadas ? plural(gravadas, 'gravada', 'gravadas') : '',
      esperando ? `⏳ ${esperando} esperando` : ''].filter(Boolean).join(' · '),
    vazio: false,
  };
}

function atualizarResumosMomentos() {
  const p = atual();
  document.querySelectorAll('#momentos .momento').forEach((sec) => {
    const r = resumoMomento(p, sec.dataset.m);
    const span = sec.querySelector('.momento-resumo');
    span.textContent = r.texto;
    span.classList.toggle('vazio', r.vazio);
  });
}

function desenharMomentos() {
  const p = atual();
  const caixa = $('momentos');
  caixa.replaceChildren();
  if (convidado && p.slug && !MOMENTOS.some((m) => (p.falas[m.id] || []).length)) {
    caixa.append(el('p', { class: 'cartao dica' }, 'Ainda não tem falas para você gravar. Tire as fotos; quando '
      + 'quem te convidou puser as falas, elas aparecem aqui.'));
  }
  for (const m of MOMENTOS) {
    const falas = p.falas[m.id] || [];
    if (convidado && !falas.length) continue; // o convidado só vê o que tem para gravar
    const lista = el('div', { class: 'lista' });
    if (!falas.length) {
      lista.append(el('p', { class: 'dica' }, 'Nenhuma fala ainda.'));
      // Já tem falas nos outros momentos (por exemplo, gerou antes de o especial existir): gera só este.
      if (!convidado && MOMENTOS.some((o) => o.id !== m.id && (p.falas[o.id] || []).length)) {
        lista.append(el('button', { class: 'botao gerar-momento', 'data-acao': 'mais' }, `✨ Gerar falas do ${m.nome}`));
        if (m.id === 'especial' && (estado.ajustes.versaoPonte || 0) && estado.ajustes.versaoPonte < 3) {
          lista.append(el('p', { class: 'dica erro' }, 'Para o especial a ponte precisa estar na versão 4: '
            + 'cole o código novo no Apps Script e faça "Nova versão" na implantação.'));
        }
      }
    }
    for (const f of falas) lista.append(elFala(f));
    const r = resumoMomento(p, m.id);
    const sec = el('details', { class: 'cartao momento', 'data-m': m.id, open: momentosAbertos.has(m.id) },
      el('summary', {},
        el('h2', {}, m.nome),
        el('span', { class: 'momento-resumo' + (r.vazio ? ' vazio' : '') }, r.texto)),
      el('p', { class: 'quando' }, convidado ? `${m.quando} · ${m.dica}` : `${m.quando} · ${m.dica} · arquivos ${p.slug || '…'}_${m.id}_N`),
      lista,
      convidado ? null : el('div', { class: 'acoes-momento' },
        el('button', { class: 'botao secundario', 'data-acao': 'trocar' }, '↻ Trocar'),
        el('button', { class: 'botao secundario', 'data-acao': 'mais' }, '+ Mais'),
        el('button', { class: 'botao secundario', 'data-acao': 'minha' }, '✎ Minha fala')));
    sec.addEventListener('toggle', () => {
      if (sec.open) {
        momentosAbertos.add(m.id);
        sec.querySelectorAll('.fala .texto').forEach(autoAltura); // fechada, a caixa de texto não tinha altura
      } else {
        momentosAbertos.delete(m.id);
      }
    });
    caixa.append(sec);
  }
  requestAnimationFrame(() => document.querySelectorAll('.fala .texto').forEach(autoAltura));
}

function elFala(f) {
  const ta = el('textarea', { class: 'texto', rows: 1, 'aria-label': 'Texto da fala', placeholder: 'Escreva a fala' });
  ta.value = f.texto;
  if (convidado) ta.readOnly = true; // o convidado lê a fala; o texto é de quem convidou
  const div = el('div', { class: 'fala', 'data-id': f.id },
    ta,
    el('div', { class: 'acoes' },
      el('button', { class: 'gravar', 'data-acao': 'gravar' }),
      el('button', { class: 'ouvir', 'data-acao': 'ouvir', 'aria-label': 'Ouvir' }, '▶'),
      convidado ? null : el('button', { class: 'apagar-drive', 'data-acao': 'apagar-drive', 'aria-label': 'Apagar do Drive', title: 'Apagar do Drive' }, '🗑'),
      convidado ? null : el('button', { class: 'tirar', 'data-acao': 'tirar', 'aria-label': 'Tirar da lista' }, '✕')),
    // Com a voz dele pronta (ElevenLabs): a IA fala o texto com a voz dele, ou você grava e ela vira a voz dele.
    convidado ? null : el('div', { class: 'acoes-voz' },
      el('button', { class: 'voz-ia', 'data-acao': 'voz-ia', title: 'A ElevenLabs fala o texto com a voz dele (gasta créditos)' }, '🗣 Voz da IA'),
      el('button', { class: 'voz-trocar', 'data-acao': 'voz-trocar', title: 'Você grava e a ElevenLabs troca pela voz dele (gasta créditos)' }, '🔁 Trocar a minha voz')),
    el('div', { class: 'estado' }));
  acertarFala(div, f);
  return div;
}

// Quem gravou o áudio que está no Drive (a marca que a ponte guarda junto do arquivo).
const ORIGEM_DO_AUDIO = convidado
  ? { convidado: 'sua voz', ia: 'voz da IA', troca: 'voz trocada' }
  : { convidado: 'voz dele', ia: 'voz da IA', troca: 'voz trocada' };

function acertarFala(div, f) {
  div.classList.toggle('salva', f.estado === 'salva');
  div.querySelector('.gravar').textContent = f.n ? '● Regravar' : '● Gravar';
  div.querySelector('.ouvir').hidden = !f.n;
  const apagar = div.querySelector('.apagar-drive');
  if (apagar) apagar.hidden = f.estado !== 'salva'; // só o que já está no Drive
  const voz = div.querySelector('.acoes-voz');
  if (voz) voz.hidden = !atual().voz;
  const est = div.querySelector('.estado');
  est.replaceChildren();
  est.className = 'estado';
  delete est.dataset.acao;
  if (f.ia && !convidado) est.append(el('span', { class: 'etiqueta' }, f.ia === 'minha' ? 'sua' : f.ia));
  if (f.n && ORIGEM_DO_AUDIO[f.origem]) est.append(el('span', { class: 'etiqueta origem' }, ORIGEM_DO_AUDIO[f.origem]));
  if (f.estado === 'salva') {
    est.classList.add('bom');
    if (convidado) {
      est.append(noCelular.has(chaveDaFala(f)) ? '☁ Já foi (e 📱 guardada aqui): ' + f.arquivo
        : '☁ Já gravada: ' + f.arquivo + ' (está com quem te convidou; dá para regravar)');
    } else {
      est.append(noCelular.has(chaveDaFala(f)) ? '☁ No Drive e 📱 no celular: ' + f.arquivo
        : '☁ Só no Drive: ' + f.arquivo + ' (sem internet não toca)');
    }
  } else if (f.estado === 'pendente') {
    est.append('📱 Guardado no celular, esperando para ir ao Drive: ' + f.arquivo
      + (f.erro ? ` (${f.erro} Vai sozinho quando der.)` : ''));
  } else if (f.estado === 'enviando') {
    est.append('⇪ Enviando ' + f.arquivo + '…');
  } else if (f.estado === 'erro') {
    est.classList.add('erro');
    est.dataset.acao = 'reenviar';
    est.append('⚠ ' + f.arquivo + ' não foi para o Drive: ' + (f.erro || '') + ' Toque aqui para tentar de novo.');
  }
  if (f.ouvir) est.append(' · 👂 transcrevendo…');
  else if (f.antes) {
    est.append(el('button', { class: 'texto-antes', type: 'button', 'data-acao': 'texto-antes', title: 'Antes: ' + f.antes }, '↩ Texto de antes'));
  }
}

function redesenharFala(f) {
  const div = document.querySelector(`.fala[data-id="${f.id}"]`);
  if (div) acertarFala(div, f);
  atualizarResumosMomentos();
}

// ------------------------------------------------------------------ fotos (4 ângulos)

const urlsFotos = new Map(); // chave da foto -> URL do blob mostrado na tela

function mb(bytes) {
  return (bytes / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB';
}

// Bonequinho de cada ângulo, como guia da pose: de frente (com rosto), de lado (o nariz aponta para onde ele
// fica olhando na foto: com o ombro esquerdo para a câmera ele olha para a esquerda da foto) e de costas.
function boneco(angulo) {
  if (angulo === 'esquerda' || angulo === 'direita') {
    const lado = '<circle cx="30" cy="14" r="9"/><path d="M21.5 11.5 18 16.5l4.5 1z"/>'
      + '<circle cx="25" cy="12.5" r="1.5" fill="#120904"/>'
      + '<rect x="22.5" y="25" width="15" height="32" rx="6"/>'
      + '<g fill="none" stroke-linecap="round" stroke-linejoin="round">'
      + '<path d="M28 57 26 91h-6M32 57l2 34h-6" stroke="currentColor" stroke-width="7"/>'
      + '<path d="M30.5 30 27 53" stroke="#120904" stroke-width="8"/>' // o braço do lado da câmera, com contorno
      + '<path d="M30.5 30 27 53" stroke="currentColor" stroke-width="5"/></g>';
    return angulo === 'direita' ? `<g transform="matrix(-1 0 0 1 60 0)">${lado}</g>` : lado;
  }
  const corpo = '<circle cx="30" cy="14" r="9"/><rect x="20" y="25" width="20" height="32" rx="6"/>'
    + '<g fill="none" stroke="currentColor" stroke-linecap="round">'
    + '<path d="M22 30 11 54M38 30l11 24" stroke-width="6"/><path d="M25 57 22 92M35 57l3 35" stroke-width="7"/></g>';
  return corpo + (angulo === 'frente'
    ? '<g fill="#120904"><circle cx="26.5" cy="13" r="1.5"/><circle cx="33.5" cy="13" r="1.5"/><rect x="27" y="17.5" width="6" height="1.5" rx=".75"/></g>'
    : '<path d="M21 14a9 9 0 0 1 18 0c0 4-1.5 7-3.5 8.5h-11C22.5 21 21 18 21 14z" fill="#120904" opacity=".5"/>'); // cabelo da nuca
}

function figura(angulo, classe) {
  const a = ANGULOS.find((x) => x.id === angulo);
  const s = el('span', { class: classe, title: a ? a.nome : '' });
  s.innerHTML = `<svg viewBox="0 0 60 100" fill="currentColor" aria-hidden="true">${boneco(angulo)}</svg>`;
  return s;
}

function desenharFotos() {
  const p = atual();
  const grade = $('fotos-grade');
  grade.replaceChildren();
  for (const a of ANGULOS) {
    const div = el('div', { class: 'foto', 'data-a': a.id },
      el('div', { class: 'foto-quadro', 'data-acao': 'abrir' }, figura(a.id, 'foto-vazia')),
      el('p', { class: 'foto-nome' }, a.nome),
      el('p', { class: 'foto-dica' }, a.dica),
      el('div', { class: 'foto-botoes' },
        el('button', { class: 'botao', 'data-acao': 'camera' }, '📷 Câmera'),
        el('button', { class: 'botao secundario', 'data-acao': 'galeria' }, '🖼 Galeria')),
      el('div', { class: 'foto-barra', hidden: true }, el('div')),
      el('p', { class: 'foto-info' }),
      el('p', { class: 'foto-estado' }),
      // Foto que ainda não foi para o Drive: você confere e manda, ou exclui.
      el('div', { class: 'foto-revisao', hidden: true },
        el('button', { class: 'botao secundario', 'data-acao': 'trazer' }, '📥 Mostrar aqui'),
        el('button', { class: 'botao', 'data-acao': 'enviar' }, '☁ Enviar'),
        el('button', { class: 'botao perigo', 'data-acao': 'excluir' }, '🗑 Excluir'),
        el('button', { class: 'botao perigo', 'data-acao': 'apagar-drive' }, '🗑 Apagar do Drive')));
    grade.append(div);
    acertarFoto(div, p.fotos[a.id]);
    mostrarFoto(div, p, a.id);
  }
}

// Mostra a foto guardada no celular. A tela decodifica a foto do tamanho do quadrinho, então 200 MP não pesa.
async function mostrarFoto(div, p, angulo) {
  const foto = p.fotos[angulo];
  const quadro = div.querySelector('.foto-quadro');
  const chave = chaveFoto(p.id, angulo);
  if (!foto || !foto.arquivo) return;
  let dados = null;
  try { dados = await lerAudio(chave); } catch (x) { dados = null; }
  if (!dados || !div.isConnected) return;
  if (urlsFotos.has(chave)) URL.revokeObjectURL(urlsFotos.get(chave));
  const url = URL.createObjectURL(dados.blob);
  urlsFotos.set(chave, url);
  const img = el('img', { alt: 'Foto de ' + angulo, decoding: 'async' });
  img.onload = () => {
    if (foto.largura === img.naturalWidth && foto.altura === img.naturalHeight) return;
    foto.largura = img.naturalWidth;
    foto.altura = img.naturalHeight;
    guardar();
    acertarFoto(div, foto);
  };
  // Foto que o navegador não mostra (ex.: .heic): fica o nome do arquivo. O selinho diz o ângulo.
  img.onerror = () => { quadro.replaceChildren(el('span', { class: 'foto-texto' }, foto.arquivo), figura(angulo, 'foto-selo')); };
  img.src = url;
  quadro.replaceChildren(img, figura(angulo, 'foto-selo'));
}

function acertarFoto(div, foto) {
  desenharResumoFotos();
  const est = div.querySelector('.foto-estado');
  const info = div.querySelector('.foto-info');
  const barra = div.querySelector('.foto-barra');
  const revisao = div.querySelector('.foto-revisao');
  const btEnviar = revisao.querySelector('[data-acao="enviar"]');
  div.classList.toggle('salva', !!foto && foto.estado === 'salva');
  div.classList.toggle('local', !!foto && foto.estado === 'local');
  est.className = 'foto-estado';
  delete est.dataset.acao;
  barra.hidden = true;
  // Excluir só antes de ir para o Drive (no celular, esperando ou com erro); Enviar quando ainda não pediu;
  // Apagar do Drive quando já está lá.
  const est0 = foto && foto.arquivo ? foto.estado : '';
  revisao.hidden = !['local', 'pendente', 'erro'].concat(convidado ? [] : ['salva']).includes(est0);
  btEnviar.hidden = !['local', 'erro'].includes(est0);
  revisao.querySelector('[data-acao="excluir"]').hidden = !['local', 'pendente', 'erro'].includes(est0);
  revisao.querySelector('[data-acao="apagar-drive"]').hidden = est0 !== 'salva' || !!convidado;
  // Foto que está só no Drive (tirada em outro aparelho, ou pelo convite): dá para trazer para este.
  const chave = chaveFoto(estado.atual, div.dataset.a);
  const trazer = revisao.querySelector('[data-acao="trazer"]');
  trazer.hidden = est0 !== 'salva' || !!convidado || noCelular.has(chave) || !idDoDrive(foto.url);
  trazer.disabled = trazendo.has(chave);
  trazer.textContent = trazendo.has(chave) ? `📥 Trazendo… ${trazendo.get(chave)}%` : `📥 Mostrar aqui (${mb((foto && foto.tamanho) || 0)})`;
  btEnviar.textContent = foto && foto.estado === 'erro' ? '☁ Enviar de novo' : '☁ Enviar';
  if (!foto || !foto.arquivo) {
    est.textContent = 'Sem foto';
    info.textContent = '';
    return;
  }
  const mp = (foto.largura * foto.altura) / 1e6;
  info.textContent = (foto.largura
    ? `${foto.largura} × ${foto.altura} (${mp.toLocaleString('pt-BR', { maximumFractionDigits: mp < 10 ? 1 : 0 })} MP) · ` : '')
    + mb(foto.tamanho || 0);
  if (foto.estado === 'salva') {
    est.classList.add('bom');
    est.textContent = noCelular.has(chaveFoto(estado.atual, div.dataset.a)) ? '☁ No Drive e 📱 no celular: ' + foto.arquivo
      : convidado ? '☁ Já foi: ' + foto.arquivo : '☁ Só no Drive: ' + foto.arquivo + ' (sem internet não abre)';
  } else if (foto.estado === 'enviando') {
    est.textContent = `⇪ Enviando ${foto.progresso || 0}%`;
    barra.hidden = false;
    barra.firstChild.style.width = (foto.progresso || 0) + '%';
  } else if (foto.estado === 'erro') {
    est.classList.add('erro');
    est.textContent = '⚠ Não foi para o Drive: ' + (foto.erro || '');
  } else if (foto.estado === 'local') {
    est.classList.add('local');
    est.textContent = '📱 Só no celular. Confira (toque na foto para ver grande) e toque em Enviar.';
  } else {
    est.textContent = !estado.ajustes.ponte ? '📱 Guardada no celular. Falta a ponte nos Ajustes.'
      : '📱 Guardada no celular, esperando para ir ao Drive' + (foto.erro ? ` (${foto.erro} Vai sozinha quando der.)` : '');
  }
}

// Traz do Drive a foto que está só lá (pela ação baixar da ponte, em pedaços de 8 MB) e guarda neste aparelho,
// como se tivesse sido tirada aqui: aparece no quadro, abre grande e fica para ver sem internet.
const trazendo = new Map(); // chave da foto -> % que já veio
const idDoDrive = (url) => { const m = /\/d\/([A-Za-z0-9_-]+)/.exec(url || '') || /[?&]id=([A-Za-z0-9_-]+)/.exec(url || ''); return m ? m[1] : ''; };

async function trazerFoto(p, angulo) {
  const foto = p.fotos[angulo];
  const chave = chaveFoto(p.id, angulo);
  const id = foto && foto.estado === 'salva' ? idDoDrive(foto.url) : '';
  if (!id || trazendo.has(chave)) return;
  if (!estado.ajustes.ponte) { avisar('Para trazer a foto, ponha a ponte nos Ajustes.', true); return; }
  const arquivo = foto.arquivo;
  trazendo.set(chave, 0);
  redesenharFoto(p, angulo);
  try {
    const partes = [];
    let veio = 0;
    let total = foto.tamanho || 0;
    for (let vez = 0; vez < 100; vez++) {
      const r = await ponte('baixar', { id, inicio: veio });
      if (r.sumiu) throw new Error('ela não está mais no Drive.');
      total = r.tamanho;
      if (!r.dados) break;
      const pedaco = blobDeBase64(r.dados, '');
      partes.push(pedaco);
      veio += pedaco.size;
      trazendo.set(chave, total ? Math.min(99, Math.floor((veio * 100) / total)) : 0);
      redesenharFoto(p, angulo);
      if (veio >= total) break;
    }
    if (!total || veio !== total) throw new Error('ela veio pela metade. Tente de novo.');
    // Trocaram ou apagaram a foto enquanto vinha: não guarda a velha.
    const agora = p.fotos[angulo];
    if (!estado.personagens[p.id] || !agora || agora.arquivo !== arquivo || agora.estado !== 'salva') return;
    const tipo = agora.tipo || TIPO_DA_EXTENSAO[arquivo.split('.').pop().toLowerCase()] || 'image/jpeg';
    await guardarAudio(chave, { blob: new Blob(partes, { type: tipo }), tipo, versao: agora.versao || 0 });
    avisar(`${arquivo} está neste aparelho (dá para ver sem internet).`);
  } catch (x) {
    avisar('Não deu para trazer a foto: ' + x.message, true);
  } finally {
    trazendo.delete(chave);
    if (p.id === estado.atual) {
      const div = document.querySelector(`.foto[data-a="${angulo}"]`);
      if (div) { acertarFoto(div, p.fotos[angulo]); mostrarFoto(div, p, angulo); }
    }
    desenharRodape();
  }
}

// Foto grande na tela, para ver se ficou boa antes de mandar. Toque para fechar.
function verFoto(p, angulo) {
  const url = urlsFotos.get(chaveFoto(p.id, angulo));
  if (!url) return false;
  const a = ANGULOS.find((x) => x.id === angulo);
  const tela = el('div', { class: 'ver-foto', role: 'dialog', 'aria-label': 'Foto: ' + a.nome },
    el('img', { src: url, alt: 'Foto: ' + a.nome }),
    el('p', {}, `${a.nome} · toque para fechar`));
  tela.onclick = () => tela.remove();
  document.body.append(tela);
  return true;
}

function enviarFoto(p, angulo) {
  const foto = p.fotos[angulo];
  if (!foto || (foto.estado !== 'local' && foto.estado !== 'erro')) return;
  foto.estado = 'pendente';
  foto.erro = '';
  guardar(true);
  redesenharFoto(p, angulo);
  desenharRodape();
  if (!estado.ajustes.ponte) avisar('Ponha o link da ponte nos Ajustes: a foto vai assim que a ponte estiver lá.', true);
  enviarFotos();
}

// Tira a foto do Drive (vai para a lixeira de lá, que guarda por 30 dias) e deste celular.
async function apagarFotoDoDrive(p, angulo, botao) {
  const foto = p.fotos[angulo];
  if (!foto || foto.estado !== 'salva') return;
  if (!estado.ajustes.ponte) { avisar('Para apagar do Drive, ponha a ponte nos Ajustes.', true); return; }
  const a = ANGULOS.find((x) => x.id === angulo);
  if (!confirm(`Apagar a foto ${foto.arquivo} (${a.nome}) do Drive?\n\nEla vai para a lixeira do Drive (dá para recuperar por 30 dias) e sai deste celular.`)) return;
  botao.disabled = true;
  try {
    const r = await ponte('apagar', {
      tipo: 'foto', personagem: p.nome.trim() || p.slug, slug: p.slug, angulo, arquivo: foto.arquivo,
    });
    if (p.fotos[angulo] === foto) {
      const chave = chaveFoto(p.id, angulo);
      await apagarAudio(chave).catch(() => {});
      if (urlsFotos.has(chave)) { URL.revokeObjectURL(urlsFotos.get(chave)); urlsFotos.delete(chave); }
      delete p.fotos[angulo];
      guardar(true);
      if (p.id === estado.atual) { desenharFotos(); desenharSlug(); }
      desenharRodape();
    }
    avisar(r.apagados ? `${r.arquivo} saiu do Drive (está na lixeira de lá).` : `${r.arquivo} já não estava no Drive.`);
  } catch (x) {
    avisar('Não deu para apagar do Drive: ' + x.message, true);
  } finally {
    botao.disabled = false;
  }
}

async function excluirFoto(p, angulo) {
  const foto = p.fotos[angulo];
  if (!foto || !['local', 'pendente', 'erro'].includes(foto.estado)) return;
  const a = ANGULOS.find((x) => x.id === angulo);
  const pergunta = foto.anterior
    ? `Excluir esta foto (${a.nome})? Ela não foi para o Drive; a que já estava lá continua.`
    : `Excluir esta foto (${a.nome})? Ela ainda não foi para o Drive e vai se perder.`;
  if (!confirm(pergunta)) return;
  if (p.fotos[angulo] !== foto) return; // mudou enquanto a pergunta estava aberta
  const chave = chaveFoto(p.id, angulo);
  await apagarAudio(chave).catch(() => {});
  if (urlsFotos.has(chave)) { URL.revokeObjectURL(urlsFotos.get(chave)); urlsFotos.delete(chave); }
  // Se a foto de antes já estava no Drive, o quadro volta a mostrar essa (sem a imagem, que não fica no celular).
  if (foto.anterior) p.fotos[angulo] = foto.anterior;
  else delete p.fotos[angulo];
  guardar(true);
  if (p.id === estado.atual) { desenharFotos(); desenharSlug(); }
  desenharRodape();
}

function redesenharFoto(p, angulo) {
  if (p.id !== estado.atual) return;
  const div = document.querySelector(`.foto[data-a="${angulo}"]`);
  if (div) acertarFoto(div, p.fotos[angulo]);
}

function extensaoFoto(tipo, nome) {
  const t = String(tipo).toLowerCase();
  if (t.includes('jpeg') || t.includes('jpg')) return 'jpg';
  for (const e of ['png', 'webp', 'heic', 'heif', 'dng']) if (t.includes(e)) return e;
  const m = /\.(jpe?g|png|webp|heic|heif|dng)$/i.exec(nome || '');
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

const TIPO_DA_EXTENSAO = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', dng: 'image/x-adobe-dng' };

async function receberFoto(pid, angulo, arquivo) {
  const p = estado.personagens[pid];
  if (!p || !arquivo || !ANGULOS.some((a) => a.id === angulo)) return;
  if (!p.slug) { avisar('Ponha o nome do personagem antes das fotos.', true); return; }
  const ext = extensaoFoto(arquivo.type, arquivo.name);
  if (!/^image\//.test(arquivo.type) && !/\.(jpe?g|png|webp|heic|heif|dng)$/i.test(arquivo.name || '')) {
    avisar('Isso não parece uma foto.', true);
    return;
  }
  if (arquivo.size > 300 * 1048576) { avisar(`Foto grande demais (${mb(arquivo.size)}; o máximo é 300 MB).`, true); return; }
  const foto = p.fotos[angulo] || {};
  const versao = (foto.versao || 0) + 1;
  const tipo = arquivo.type || TIPO_DA_EXTENSAO[ext];
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  try {
    // Guarda uma cópia no celular: a foto espera você conferir e, depois do Enviar, vai para o Drive mesmo se a
    // internet cair ou o app fechar.
    await guardarAudio(chaveFoto(p.id, angulo), { blob: arquivo, tipo, versao });
  } catch (x) {
    avisar('Não deu para guardar a foto no celular (falta espaço?): ' + ((x && x.message) || x), true);
    return;
  }
  // A que já estava no Drive fica anotada: se excluir a nova, o quadro volta a dizer que tem foto lá.
  const noDrive = foto.estado === 'salva' ? foto : foto.anterior;
  p.fotos[angulo] = {
    arquivo: `${p.slug}_${angulo}.${ext}`, tipo, tamanho: arquivo.size, versao, estado: 'local',
    erro: '', progresso: 0, sessao: '', sessaoVersao: 0, url: '', largura: 0, altura: 0,
  };
  if (noDrive) {
    const { anterior: _velha, ...dela } = noDrive;
    p.fotos[angulo].anterior = { ...dela, estado: 'salva', sessao: '', progresso: 0 };
  }
  guardar(true);
  if (p.id === estado.atual) {
    const div = document.querySelector(`.foto[data-a="${angulo}"]`);
    if (div) { acertarFoto(div, p.fotos[angulo]); mostrarFoto(div, p, angulo); }
    desenharSlug();
  }
  desenharRodape();
}

// Resumo das fotos na sanfona fechada: quantas das 4 já tem e onde estão.
function desenharResumoFotos() {
  const fotos = ANGULOS.map((a) => atual().fotos[a.id]).filter((f) => f && f.arquivo);
  const conta = (estados) => fotos.filter((f) => estados.includes(f.estado)).length;
  const noDrive = conta(['salva']);
  const conferir = conta(['local']);
  const esperando = conta(['pendente', 'erro', 'enviando']);
  const span = $('resumo-fotos');
  span.textContent = [`${fotos.length} de ${ANGULOS.length}`, noDrive ? `${noDrive} no Drive` : '',
    conferir ? `📱 ${conferir} para conferir` : '', esperando ? `⏳ ${esperando} esperando` : ''].filter(Boolean).join(' · ');
  span.classList.toggle('vazio', !fotos.length);
}

function desenharRodape() {
  desenharResumoFotos();
  const p = atual();
  const link = $('link-pasta');
  link.hidden = !p.pasta;
  if (p.pasta) link.href = p.pasta;
  // O que está guardado no celular esperando o Drive, por personagem.
  const naFila = ['pendente', 'erro', 'enviando'];
  const plural = (k, um, varios) => `${k} ${k > 1 ? varios : um}`;
  const lista = [];
  let nl = 0;
  for (const q of Object.values(estado.personagens)) {
    let a = 0;
    let fo = 0;
    for (const m of MOMENTOS) for (const f of q.falas[m.id] || []) if (naFila.includes(f.estado)) a++;
    for (const f of Object.values(q.fotos || {})) {
      if (naFila.includes(f.estado)) fo++;
      else if (f.estado === 'local') nl++;
    }
    const coisas = [a ? plural(a, 'áudio', 'áudios') : '', fo ? plural(fo, 'foto', 'fotos') : ''].filter(Boolean).join(' e ');
    if (coisas) lista.push(`${q.nome.trim() || '(sem nome)'}: ${coisas}`);
  }
  const pend = $('pendentes');
  const partes = [];
  if (lista.length) {
    partes.push(`📱 Guardado no celular, esperando para ir ao Drive: ${lista.join(' · ')}.`);
    partes.push(navigator.onLine ? 'Vai sozinho; toque aqui para tentar agora.'
      : 'Sem internet agora: vai sozinho quando ela voltar (com o app aberto, ou quando você abrir de novo).');
  }
  if (nl) partes.push(`${nl} foto(s) só no celular: confira e toque em ☁ Enviar.`);
  const p0 = atual();
  const audiosAqui = MOMENTOS.reduce((n, m) => n + (p0.falas[m.id] || []).filter((f) => f.n && noCelular.has(chaveDaFala(f))).length, 0);
  const fotosAqui = ANGULOS.filter((a) => p0.fotos[a.id] && noCelular.has(chaveFoto(p0.id, a.id))).length;
  const aqui = audiosAqui || fotosAqui
    ? ` 📱 Neste celular (dá para ouvir e ver sem internet): ${[audiosAqui ? plural(audiosAqui, 'áudio', 'áudios') : '',
      fotosAqui ? plural(fotosAqui, 'foto', 'fotos') : ''].filter(Boolean).join(' e ')} de ${p0.nome.trim() || '(sem nome)'}.`
    : '';
  pend.textContent = (partes.length ? partes.join(' ') : convidado ? 'Tudo que você gravou já foi.' : 'Tudo que foi gravado já está no Drive.')
    + aqui + textoDaCopia();
  pend.classList.toggle('erro', partes.length > 0);
  pend.dataset.acao = lista.length ? 'reenviar' : '';
  desenharBoasVindas(); // no convite, o "N de M falas · N de 4 fotos" de cima
}

let esperaAviso = 0;
function avisar(texto, erro) {
  const a = $('aviso');
  a.textContent = texto;
  a.classList.toggle('erro', !!erro);
  a.hidden = false;
  clearTimeout(esperaAviso);
  esperaAviso = setTimeout(() => { a.hidden = true; }, erro ? 6000 : 3500);
}

// ------------------------------------------------------------------ gerar falas

function checarPersonagem() {
  const p = atual();
  if (!p.nome.trim()) { avisar('Ponha o nome do personagem.', true); $('nome').focus(); return null; }
  if (!p.historia.trim()) {
    avisar('Conte a história dele (pode falar no 🎤).', true);
    $('sanfona-historia').open = true;
    $('historia').focus();
    return null;
  }
  return p;
}

async function gerar(momentos, modo) {
  if (ocupado) return;
  const p = checarPersonagem();
  if (!p) return;
  const lista = momentos || MOMENTOS.map((m) => m.id);
  const jaTem = {};
  for (const m of lista) jaTem[m] = (p.falas[m] || []).map((f) => f.texto).filter(Boolean);
  const aj = estado.ajustes;
  const status = $('status-gerar');
  ocupado = true;
  document.querySelectorAll('#bt-gerar, [data-acao="trocar"], [data-acao="mais"]').forEach((b) => { b.disabled = true; });
  let i = 0;
  status.className = 'status';
  status.textContent = `${nomeDaIA(aj.ia)}: ${ESPERA[0]}`;
  const giro = setInterval(() => {
    i = (i + 1) % ESPERA.length;
    status.textContent = `${nomeDaIA(aj.ia)}: ${ESPERA[i]}`;
  }, 1800);
  const t0 = performance.now();
  try {
    const r = await ponte('gerar', {
      ia: aj.ia, modeloGrok: aj.modeloGrok, esforco: aj.esforco, quantas: aj.quantas,
      nome: p.nome.trim(), historia: p.historia.trim(), extra: (p.extra || '').trim(), momentos: lista, jaTem,
    });
    let novasTotal = 0;
    for (const m of lista) {
      const novas = (r.falas[m] || []).slice(0, aj.quantas)
        .map((texto) => ({ id: novoId(), texto, ia: r.ia, n: null, estado: 'nova', fixa: false }));
      novasTotal += novas.length;
      const velhas = p.falas[m] || [];
      p.falas[m] = modo === 'mais' ? velhas.concat(novas) : velhas.filter((f) => f.fixa || f.n).concat(novas);
    }
    guardar(true);
    desenharMomentos();
    status.className = 'status bom';
    status.textContent = `${novasTotal} falas novas pelo ${nomeDaIA(r.ia)} (${r.modelo}) em ${((performance.now() - t0) / 1000).toFixed(0)} s.`;
    if (lista.includes('especial') && r.falas && 'especial' in r.falas && (estado.ajustes.versaoPonte || 0) < 3) {
      estado.ajustes.versaoPonte = VERSAO_PONTE; // devolveu o especial: a ponte é nova
      guardar(true);
    }
    if (lista.includes('especial') && !(r.falas && 'especial' in r.falas)) {
      estado.ajustes.versaoPonte = 2; // só a ponte velha não devolve o especial
      guardar(true);
      desenharMomentos();
      status.className = 'status erro';
      status.textContent += ' O especial ficou sem falas: ' + PONTE_VELHA;
    }
    if (!momentos) document.querySelector('.momento').scrollIntoView({ behavior: 'smooth' });
  } catch (x) {
    status.className = 'status erro';
    status.textContent = x.message;
    avisar(x.message, true);
  } finally {
    clearInterval(giro);
    ocupado = false;
    document.querySelectorAll('#bt-gerar, [data-acao="trocar"], [data-acao="mais"]').forEach((b) => { b.disabled = false; });
  }
}

// ------------------------------------------------------------------ gravar uma fala

let gravacao = null;

// Tela de gravar: mostra o texto em letra grande, grava e devolve { blob, mime, duracao } (null se cancelou ou
// ficou curto demais). Serve para gravar a fala e para gravar a sua voz que vai virar a dele (🔁).
async function gravarNaTela(titulo, texto) {
  const tela = $('gravador');
  const parar = $('gr-parar');
  const tempo = $('gr-tempo');
  const nivel = $('gr-nivel');
  $('gr-momento').textContent = titulo;
  $('gr-texto').textContent = texto;
  tempo.textContent = 'Preparando o microfone…';
  tempo.classList.remove('gravando');
  nivel.style.width = '0';
  parar.disabled = true;
  tela.hidden = false;

  let relogio = 0;
  let terminar;
  const fim = new Promise((ok) => { terminar = ok; });
  const sair = (r) => {
    clearInterval(relogio);
    tela.hidden = true;
    gravacao = null;
    $('gr-cancelar').onclick = null;
    parar.onclick = null;
    terminar(r);
  };
  $('gr-cancelar').onclick = () => {
    if (gravacao && gravacao.cancelar) gravacao.cancelar();
    sair(null);
  };

  try {
    gravacao = {};
    const g = await comecarGravacao((pico) => { nivel.style.width = Math.min(100, pico * 140) + '%'; });
    if (tela.hidden) { g.cancelar(); return fim; } // cancelou enquanto o microfone abria
    gravacao = g;
  } catch (x) {
    sair(null);
    avisar(erroMicrofone(x), true);
    return fim;
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const g = gravacao;
  tempo.classList.add('gravando');
  parar.disabled = false;
  relogio = setInterval(() => {
    const seg = (performance.now() - g.inicio) / 1000;
    tempo.textContent = `● GRAVANDO ${seg.toFixed(1)} s`;
    if (seg >= FALA_MAX_S) parar.click();
  }, 100);

  parar.onclick = async () => {
    parar.disabled = true;
    const r = await g.parar();
    if (r.duracao < 0.4 || r.blob.size < 800) { sair(null); avisar('Ficou curto demais. Grave de novo.', true); return; }
    sair(r);
  };
  return fim;
}

const nomeDoMomento = (m) => (MOMENTOS.find((x) => x.id === m) || { nome: m }).nome;

async function gravarFala(id) {
  const p = atual();
  const achou = acharFala(p, id);
  if (!achou || gravacao || ditado) return;
  const { m, f } = achou;
  if (!p.slug) { avisar('Ponha o nome do personagem antes de gravar.', true); return; }
  // Sem texto também dá: o que for dito vira o texto (ouvirPendentes). Precisa da ponte.
  if (!f.texto.trim() && (convidado || !estado.ajustes.ponte)) { avisar('Escreva a fala antes de gravar.', true); return; }
  if (!estado.ajustes.ponte) avisar('A ponte não está ligada: o áudio fica no celular até você ligar.', true);
  const r = await gravarNaTela(`${p.nome} · ${nomeDoMomento(m)}`, f.texto || 'Pode falar: o texto sai do que você disser.');
  if (!r) return;
  await guardarGravacao(p, m, f, r.blob, r.mime, 'app');
}

// Guarda o áudio da fala no celular (IndexedDB) e põe na fila do Drive: a gravação do microfone, a voz da IA
// (origem "ia") ou a sua voz trocada pela dele ("troca"). É ele que vai para o Drive, agora ou quando tiver
// internet. No convite, tudo que sai daqui é gravação da própria pessoa.
async function guardarGravacao(p, m, f, blob, mime, origem) {
  const versao = (f.versao || 0) + 1;
  try {
    await guardarAudio(chaveDaFala(f), { blob, mime, versao });
  } catch (x) {
    avisar('Não deu para guardar o áudio no celular (falta espaço?): ' + ((x && x.message) || x), true);
    return false;
  }
  if (f.n == null) {
    p.contador[m] = (p.contador[m] || 0) + 1;
    f.n = p.contador[m];
  }
  f.ext = extensao(mime);
  f.arquivo = `${p.slug}_${m}_${f.n}.${f.ext}`;
  f.fixa = true;
  f.estado = 'pendente';
  f.erro = '';
  f.versao = versao;
  f.origem = convidado ? 'convidado' : origem;
  delete f.antes;
  // Gravada com a voz de alguém: o texto passa a ser o que foi dito. A voz da IA já fala o próprio texto.
  if (!convidado && origem !== 'ia') f.ouvir = { versao, texto: f.texto };
  else delete f.ouvir;
  guardar(true);
  redesenharFala(f);
  desenharSlug();
  desenharRodape();
  desenharBoasVindas();
  enviarPendentes();
  ouvirPendentes();
  return true;
}

// ------------------------------------------------------------------ transcrever na hora
//
// Gravou, a ponte ouve (o Whisper do Groq, o mesmo do ditado) e o texto da fala vira o que foi dito (pedido do
// usuário em 25/12/2026). f.ouvir marca a que falta ouvir: sem internet ela espera e vai depois, como o áudio.
// Se deu quase igual ao que estava escrito, fica o escrito: a diferença é erro de quem ouviu ("Brona" por "Bruna").
// f.antes guarda o texto trocado, para o ↩. Mudou o texto à mão enquanto a ponte ouvia: vale o da mão.
const QUASE_IGUAL = 0.85;

function parecidas(a, b) {
  const limpa = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const x = limpa(a);
  const y = limpa(b);
  if (!x || !y) return 0;
  const linha = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    let canto = linha[0];
    linha[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const cima = linha[j];
      linha[j] = Math.min(cima + 1, linha[j - 1] + 1, canto + (x[i - 1] === y[j - 1] ? 0 : 1));
      canto = cima;
    }
  }
  return 1 - linha[y.length] / Math.max(x.length, y.length);
}

// Põe o texto na fala e na tela.
function mudarTexto(f, texto) {
  f.texto = texto;
  const ta = document.querySelector(`.fala[data-id="${f.id}"] .texto`);
  if (ta) { ta.value = texto; autoAltura(ta); }
  redesenharFala(f);
}

function proximaParaOuvir() {
  for (const p of Object.values(estado.personagens)) {
    for (const m of MOMENTOS) for (const f of p.falas[m.id] || []) if (f.ouvir) return { p, f };
  }
  return null;
}

let ouvindo = false;
async function ouvirPendentes() {
  if (ouvindo || convidado || !estado.ajustes.ponte || !proximaParaOuvir()) return;
  if (!navigator.onLine) { agendarReenvio(); return; }
  ouvindo = true;
  const mudou = new Set();
  try {
    for (let vez = proximaParaOuvir(); vez; vez = proximaParaOuvir()) {
      const { p, f } = vez;
      const pedido = f.ouvir;
      const a = await lerAudio(chaveDaFala(f)).catch(() => null);
      let texto = '';
      let erro = '';
      if (a) {
        try {
          texto = (await ponte('transcrever', { audio: await base64(a.blob), mime: a.mime || a.blob.type })).texto;
        } catch (x) {
          if (x.rede || /429/.test(x.message)) { agendarReenvio(); return; } // continua marcada: tenta depois
          erro = x.message;
        }
      }
      if (f.ouvir !== pedido) continue; // regravou enquanto ouvia: ouve a nova
      delete f.ouvir;
      if (erro) avisar('Gravou, mas não deu para transcrever: ' + erro, true);
      else if (texto && f.texto === pedido.texto && parecidas(texto, f.texto) < QUASE_IGUAL) {
        f.antes = f.texto;
        mudarTexto(f, texto);
        mudou.add(p);
      }
      guardar(true);
      redesenharFala(f);
    }
  } finally {
    ouvindo = false;
    for (const p of mudou) mandarResumo(p);
  }
}

// O _falas.txt do Drive com os textos de agora.
function mandarResumo(p) {
  if (p.slug && temGravacao(p)) ponte('resumo', { slug: p.slug, personagem: p.nome.trim(), resumo: resumo(p) }).catch(() => {});
}

// Correções coladas (Ajustes): uma fala por linha, "tata_inicio_2 | o texto certo". A fala é achada pelo nome do
// arquivo, em qualquer personagem.
function corrigirFalas(colado) {
  const porArquivo = new Map();
  for (const p of Object.values(estado.personagens)) {
    for (const m of MOMENTOS) for (const f of p.falas[m.id] || []) if (f.arquivo) porArquivo.set(f.arquivo.replace(/\.[^.]+$/, ''), { p, f });
  }
  const r = { mudou: 0, iguais: 0, faltou: [] };
  const mexidos = new Set();
  for (const linha of colado.split(/\r?\n/)) {
    const c = /^\s*([a-z0-9_]+)(?:\.\w+)?\s*\|\s*(.+?)\s*$/.exec(linha);
    if (!c) continue;
    const achou = porArquivo.get(c[1]);
    if (!achou) { r.faltou.push(c[1]); continue; }
    if (achou.f.texto === c[2]) { r.iguais++; continue; }
    achou.f.antes = achou.f.texto;
    delete achou.f.ouvir;
    mudarTexto(achou.f, c[2]);
    mexidos.add(achou.p);
    r.mudou++;
  }
  guardar(true);
  for (const p of mexidos) mandarResumo(p);
  return r;
}

// Tira o áudio do Drive (vai para a lixeira de lá, que guarda por 30 dias). A fala continua na lista, sem
// áudio, para gravar de novo se quiser; a próxima gravação ganha outro número.
async function apagarFalaDoDrive(p, m, f, botao) {
  if (f.estado !== 'salva' || !f.arquivo) return;
  if (!estado.ajustes.ponte) { avisar('Para apagar do Drive, ponha a ponte nos Ajustes.', true); return; }
  if (!confirm(`Apagar ${f.arquivo} do Drive?\n\nEle vai para a lixeira do Drive (dá para recuperar por 30 dias) e sai deste celular. A fala continua na lista, sem áudio, para gravar de novo se quiser.`)) return;
  botao.disabled = true;
  try {
    const r = await ponte('apagar', {
      tipo: 'audio', personagem: p.nome.trim() || p.slug, slug: p.slug, arquivo: f.arquivo, resumo: resumo(p, f.id),
    });
    await apagarAudio(chaveDaFala(f)).catch(() => {});
    f.n = null;
    f.arquivo = '';
    f.url = '';
    f.erro = '';
    f.origem = '';
    f.salvaEm = 0;
    f.estado = 'nova';
    guardar(true);
    redesenharFala(f);
    desenharSlug();
    desenharRodape();
    avisar(r.apagados ? `${r.arquivo} saiu do Drive (está na lixeira de lá).` : `${r.arquivo} já não estava no Drive.`);
  } catch (x) {
    avisar('Não deu para apagar do Drive: ' + x.message, true);
  } finally {
    botao.disabled = false;
  }
}

// ------------------------------------------------------------------ mandar para o Drive

// semAudio: id de uma fala que vai sair do Drive (o resumo já sai sem ela).
function resumo(p, semAudio) {
  const agora = new Date().toLocaleString('pt-BR');
  const linhas = [
    `Fatal Kombate - falas de ${p.nome} (arquivos ${p.slug}_<momento>_<n>)`,
    `Atualizado em ${agora} pelo app de falas.`,
    '',
    'História:',
    p.historia.trim(),
  ];
  for (const m of MOMENTOS) {
    linhas.push('', `== ${m.nome} (${m.quando}) ==`);
    const falas = p.falas[m.id] || [];
    if (!falas.length) linhas.push('(nenhuma)');
    for (const f of falas) linhas.push(`${f.n && f.id !== semAudio ? f.arquivo : '(sem áudio)'}  ${f.texto}`);
  }
  return linhas.join('\n') + '\n';
}

let enviando = false;
const temAudioEsperando = () => Object.values(estado.personagens).some((p) =>
  MOMENTOS.some((m) => (p.falas[m.id] || []).some((f) => f.estado === 'pendente' || f.estado === 'erro')));

async function enviarPendentes() {
  if (enviando || !estado.ajustes.ponte) { desenharRodape(); return; }
  if (!navigator.onLine) { if (temAudioEsperando()) agendarReenvio(); desenharRodape(); return; }
  enviando = true;
  try {
    for (let volta = 0; volta < 5; volta++) {
      let algum = false;
      for (const p of Object.values(estado.personagens)) {
        for (const m of MOMENTOS) {
          for (const f of p.falas[m.id] || []) {
            if (f.estado !== 'pendente' && f.estado !== 'erro') continue;
            const audio = await lerAudio(chaveDaFala(f));
            if (!audio) { f.estado = 'erro'; f.erro = 'o áudio sumiu do celular, grave de novo.'; redesenharFala(f); continue; }
            algum = true;
            f.estado = 'enviando';
            redesenharFala(f);
            try {
              const dados = {
                personagem: p.nome.trim() || p.slug, slug: p.slug, arquivo: f.arquivo, mime: audio.mime,
                momento: m.id, texto: f.texto, fala: f.id, origem: f.origem || 'app', audio: await base64(audio.blob),
              };
              if (!convidado) dados.resumo = resumo(p); // o resumo das falas é do dono
              const r = await ponte('salvar', dados);
              if (r.url) f.url = r.url;
              if (r.pasta) p.pasta = r.pasta;
              // Outro celular (o do convidado, por exemplo) já tinha usado esse número: a ponte deu o próximo livre.
              if (r.arquivo && r.arquivo !== f.arquivo && (f.versao || 0) === (audio.versao || 0)) {
                f.arquivo = r.arquivo;
                f.n = r.n;
                f.ext = extensao(audio.mime);
              }
              if (r.n && r.n > (p.contador[m.id] || 0)) p.contador[m.id] = r.n;
              if (r.modificado) f.salvaEm = r.modificado;
              // Regravou enquanto enviava: manda a versão nova na próxima volta.
              f.estado = (f.versao || 0) === (audio.versao || 0) ? 'salva' : 'pendente';
              f.erro = '';
              esperaReenvio = 15000;
            } catch (x) {
              f.estado = x.rede ? 'pendente' : 'erro';
              f.erro = x.message;
              if (x.rede) {
                // Sem internet ou internet fraca: o áudio continua guardado no celular e vai sozinho depois.
                guardar(true);
                redesenharFala(f);
                agendarReenvio();
                return;
              }
            }
            guardar(true);
            redesenharFala(f);
            desenharRodape();
            if (!navigator.onLine) { agendarReenvio(); return; }
          }
        }
      }
      if (!algum) break;
      const falta = Object.values(estado.personagens).some((p) =>
        MOMENTOS.some((m) => (p.falas[m.id] || []).some((f) => f.estado === 'pendente')));
      if (!falta) break;
    }
  } finally {
    enviando = false;
    desenharRodape();
  }
}

// Fotos: fila própria, para uma foto grande não segurar os áudios.
let enviandoFotos = false;
let diretoNaoDa = false; // o navegador já recusou mandar direto ao Drive: nesta vez vai tudo pela ponte

const fotoPendente = () => Object.values(estado.personagens).some((p) =>
  Object.values(p.fotos || {}).some((f) => f.estado === 'pendente'));
const fotoEsperando = () => Object.values(estado.personagens).some((p) =>
  Object.values(p.fotos || {}).some((f) => f.estado === 'pendente' || f.estado === 'erro'));

async function enviarFotos() {
  if (enviandoFotos || !estado.ajustes.ponte) { desenharRodape(); return; }
  if (!navigator.onLine) { if (fotoEsperando()) agendarReenvio(); desenharRodape(); return; }
  enviandoFotos = true;
  try {
    for (let volta = 0; volta < 5; volta++) {
      let algum = false;
      for (const p of Object.values(estado.personagens)) {
        for (const a of ANGULOS) {
          const foto = (p.fotos || {})[a.id];
          if (!foto || (foto.estado !== 'pendente' && foto.estado !== 'erro')) continue;
          const dados = await lerAudio(chaveFoto(p.id, a.id)).catch(() => null);
          if (p.fotos[a.id] !== foto || foto.estado === 'local') continue; // excluiu ou trocou enquanto lia
          if (!dados) { foto.estado = 'erro'; foto.erro = 'a foto sumiu do celular, tire de novo.'; redesenharFoto(p, a.id); continue; }
          algum = true;
          foto.estado = 'enviando';
          foto.progresso = 0;
          foto.erro = '';
          redesenharFoto(p, a.id);
          desenharRodape();
          try {
            await mandarFoto(p, a.id, foto, dados);
            foto.estado = 'salva';
            delete foto.anterior;
            // Tirou outra foto enquanto esta subia: a nova espera você mandar, e esta fica anotada como a do Drive.
            const agora = p.fotos[a.id];
            if (agora && agora !== foto && agora.estado !== 'salva') {
              const { anterior: _velha, ...dela } = foto;
              agora.anterior = { ...dela, sessao: '', progresso: 0 };
            }
            esperaReenvio = 15000;
          } catch (x) {
            foto.estado = x.rede ? 'pendente' : 'erro';
            foto.erro = x.message;
            if (x.rede) {
              // Internet caiu ou está fraca: a foto (e o pedaço que já chegou ao Drive) fica e continua depois.
              guardar(true);
              redesenharFoto(p, a.id);
              agendarReenvio();
              return;
            }
          }
          guardar(true);
          redesenharFoto(p, a.id);
          desenharRodape();
          if (!navigator.onLine) { agendarReenvio(); return; }
        }
      }
      if (!algum || !fotoPendente()) break;
    }
  } finally {
    enviandoFotos = false;
    desenharRodape();
  }
}

async function mandarFoto(p, angulo, foto, dados) {
  const blob = dados.blob;
  const total = blob.size;
  const tipo = dados.tipo || blob.type || 'image/jpeg';
  const base = { personagem: p.nome.trim() || p.slug, slug: p.slug, angulo, arquivo: foto.arquivo, mime: tipo };
  const andou = (bytes) => {
    const pct = Math.min(100, Math.floor(100 * bytes / total));
    if (pct === foto.progresso) return;
    foto.progresso = pct;
    redesenharFoto(p, angulo);
  };
  const perguntar = () => ponte('fotoParte', { sessao: foto.sessao, tamanho: total, mime: tipo });
  const abrir = async () => {
    const r = await ponte('fotoIniciar', Object.assign({ tamanho: total, origem: location.origin }, base));
    foto.sessao = r.sessao;
    foto.sessaoVersao = dados.versao;
    guardar(true);
  };
  let id = '';
  let recebido = -1;

  // 1. O app fechou ou a internet caiu no meio: pergunta ao Drive quanto já chegou e continua dali.
  if (foto.sessao && foto.sessaoVersao === dados.versao) {
    const st = await perguntar().catch((x) => { if (x.message === PONTE_VELHA || x.rede) throw x; return { expirou: true }; });
    if (st.completo) id = st.id;
    else if (!st.expirou) recebido = st.recebido;
  }

  // 2. Envio novo: tenta mandar a foto inteira direto ao Drive (mais rápido, sem passar pela ponte).
  if (!id && recebido < 0) {
    await abrir();
    recebido = 0;
    if (!diretoNaoDa) {
      try {
        const j = await mandarDireto(foto.sessao, blob, andou);
        if (j && j.id) id = j.id;
      } catch (x) {
        if (!x.andou) diretoNaoDa = true;
      }
      if (!id) {
        const st = await perguntar().catch((x) => { if (x.rede) throw x; return { expirou: true }; });
        if (st.completo) id = st.id;
        else if (!st.expirou) recebido = st.recebido;
        else { await abrir(); recebido = 0; }
      }
    }
  }

  // 3. O resto vai em pedaços de 4 MB pela ponte.
  while (!id) {
    andou(recebido);
    const fim = Math.min(recebido + PEDACO_FOTO, total);
    const r = await ponte('fotoParte', {
      sessao: foto.sessao, tamanho: total, mime: tipo, inicio: recebido, dados: await base64(blob.slice(recebido, fim)),
    });
    if (r.expirou) { foto.sessao = ''; throw new Error('o envio expirou no Drive.'); }
    if (r.completo) id = r.id;
    else if (r.recebido > recebido) recebido = r.recebido;
    else throw new Error('o Drive não aceitou o pedaço da foto.');
  }
  andou(total);
  const fim = await ponte('fotoPronta', Object.assign({ id }, base));
  foto.url = fim.url || '';
  foto.sessao = '';
  if (fim.modificado) foto.modificado = fim.modificado;
  if (fim.pasta) p.pasta = fim.pasta;
}

// Manda a foto inteira para o link da sessão do Drive. Se o navegador não deixar (CORS), falha sem ter
// mandado nada (x.andou = false); se cair no meio, a ponte pergunta ao Drive quanto chegou.
function mandarDireto(url, blob, aoAndar) {
  return new Promise((ok, falha) => {
    const x = new XMLHttpRequest();
    let andou = false;
    let parado = 0;
    const vigiar = () => { clearTimeout(parado); parado = setTimeout(() => x.abort(), 60000); };
    const erro = (msg) => { clearTimeout(parado); const e = new Error(msg); e.andou = andou; falha(e); };
    x.open('PUT', url);
    x.upload.onprogress = (e) => { if (e.loaded > 0) andou = true; vigiar(); aoAndar(e.loaded); };
    x.onload = () => {
      clearTimeout(parado);
      if (x.status !== 200 && x.status !== 201) { andou = true; erro('O Drive respondeu ' + x.status); return; }
      try { ok(JSON.parse(x.responseText)); } catch (e) { ok({}); }
    };
    x.onerror = () => erro('Não deu para mandar direto ao Drive.');
    x.onabort = () => erro('O envio direto parou.');
    vigiar();
    x.send(blob);
  });
}

function enviarTudo() {
  enviarPendentes();
  ouvirPendentes();
  enviarFotos();
  if (!convidado) atualizarConvites();
}

// ------------------------------------------------------------------ convite (link para a pessoa gravar)
//
// O dono cria um link por personagem. Quem abre o link vê só as falas dele, grava com a própria voz e tira as
// fotos; a ponte só deixa o convite gravar e mandar fotos daquele personagem. Mudou as falas aqui? O convite
// recebe a lista nova sozinho (vigiarConvites). O que a pessoa gravou aparece aqui em "Ver o que chegou".

function falasDoConvite(p) {
  const falas = {};
  for (const m of MOMENTOS) {
    falas[m.id] = (p.falas[m.id] || []).filter((f) => f.texto.trim()).map((f) => {
      const item = { id: f.id, texto: f.texto.trim() };
      if (f.estado === 'salva' && f.arquivo) item.arquivo = f.arquivo; // áudio antigo, sem a marca da fala no Drive
      return item;
    });
  }
  return falas;
}

const dadosDoConvite = (p) => ({ slug: p.slug, personagem: p.nome.trim() || p.slug, falas: falasDoConvite(p), contador: p.contador || {} });
const linkDoConvite = (p) => location.origin + location.pathname
  + '#ponte=' + encodeURIComponent(estado.ajustes.ponte) + '&convite=' + p.convite.codigo;

let esperaConvites = 0;
function vigiarConvites() {
  clearTimeout(esperaConvites);
  esperaConvites = setTimeout(atualizarConvites, 2500);
}

let atualizandoConvites = false;
async function atualizarConvites() {
  if (convidado || atualizandoConvites || !estado.ajustes.ponte || !navigator.onLine) return;
  atualizandoConvites = true;
  try {
    for (const p of Object.values(estado.personagens)) {
      if (!p.convite) continue;
      const dados = dadosDoConvite(p);
      const assinatura = JSON.stringify(dados);
      if (assinatura === p.convite.enviado) continue;
      try {
        const r = await ponte('conviteAtualizar', Object.assign({ codigo: p.convite.codigo }, dados));
        if (r.cancelado) delete p.convite; // cancelado em outro lugar: o app esquece dele
        else { p.convite.enviado = assinatura; p.convite.erro = ''; }
      } catch (x) {
        if (x.rede) { agendarReenvio(); break; }
        p.convite.erro = x.message;
      }
      localStorage.setItem(CHAVE_ESTADO, JSON.stringify(estado));
      if (p.id === estado.atual) desenharConvite();
    }
  } finally {
    atualizandoConvites = false;
  }
}

function desenharConvite() {
  if (convidado) return;
  const p = atual();
  const corpo = $('convite-corpo');
  const resumoConvite = $('resumo-convite');
  resumoConvite.textContent = p.convite ? 'link aberto' : 'sem link';
  resumoConvite.classList.toggle('vazio', !p.convite);
  corpo.replaceChildren();
  if (!p.convite) {
    corpo.append(el('div', { class: 'convite-botoes' }, el('button', { class: 'botao', 'data-acao': 'criar' }, '🔗 Criar link de convite')));
    return;
  }
  const entrada = el('input', { type: 'text', class: 'convite-link', readonly: true, 'aria-label': 'Link de convite' });
  entrada.value = linkDoConvite(p);
  corpo.append(entrada,
    el('p', { class: 'dica' }, `Quem tiver este link grava as falas de ${p.nome.trim() || p.slug}: mande só para a própria pessoa.`),
    el('p', { class: 'dica erro', hidden: !p.convite.erro }, 'O convite não recebeu as falas novas: ' + (p.convite.erro || '')),
    el('div', { class: 'convite-botoes' },
      el('button', { class: 'botao', 'data-acao': 'copiar' }, '📋 Copiar'),
      navigator.share ? el('button', { class: 'botao', 'data-acao': 'mandar' }, '📤 Mandar') : null,
      el('button', { class: 'botao secundario', 'data-acao': 'chegou' }, '🔄 Ver o que chegou'),
      el('button', { class: 'botao perigo', 'data-acao': 'cancelar' }, '✕ Cancelar o link')));
}

function statusConvite(texto, tipo) {
  const st = $('convite-status');
  st.className = 'status' + (tipo ? ' ' + tipo : '');
  st.textContent = texto;
}

async function criarConvite(botao) {
  const p = atual();
  if (!p.nome.trim() || !p.slug) { avisar('Ponha o nome do personagem antes do convite.', true); $('nome').focus(); return; }
  if (!estado.ajustes.ponte) { avisar('Ligue a ponte em Ajustes (⚙) antes do convite.', true); return; }
  if (!MOMENTOS.some((m) => (p.falas[m.id] || []).some((f) => f.texto.trim()))
    && !confirm('Ainda não tem falas. Criar o link assim mesmo? A pessoa já pode tirar as fotos, e as falas aparecem lá quando você puser aqui.')) return;
  botao.disabled = true;
  statusConvite('Criando o link…');
  try {
    const dados = dadosDoConvite(p);
    const r = await ponte('conviteCriar', dados);
    p.convite = { codigo: r.convite, criado: Date.now(), enviado: JSON.stringify(dados), erro: '' };
    guardar(true);
    desenharConvite();
    desenharSlug();
    statusConvite('Link pronto! Copie ou mande para a pessoa.', 'bom');
  } catch (x) {
    statusConvite(x.message, 'erro');
  } finally {
    botao.disabled = false;
  }
}

async function copiarConvite() {
  const link = linkDoConvite(atual());
  try {
    await navigator.clipboard.writeText(link);
  } catch (x) {
    const entrada = document.querySelector('#convite-corpo .convite-link');
    entrada.select();
    document.execCommand('copy');
  }
  avisar('Link copiado. Mande só para a própria pessoa.');
}

async function cancelarConvite(botao) {
  const p = atual();
  if (!p.convite) return;
  if (!confirm(`Cancelar o link de ${p.nome.trim() || p.slug}?\n\nQuem tiver o link não grava mais nada. O que já chegou continua no Drive.`)) return;
  botao.disabled = true;
  statusConvite('Cancelando…');
  try {
    await ponte('conviteCancelar', { codigo: p.convite.codigo, slug: p.slug });
    delete p.convite;
    guardar(true);
    desenharConvite();
    desenharSlug();
    statusConvite('Link cancelado.', 'bom');
  } catch (x) {
    statusConvite('Não deu para cancelar: ' + x.message, 'erro');
    botao.disabled = false;
  }
}

// ------------------------------------------------------------------ sincronizar (o que chegou no Drive)
//
// Pergunta à ponte o que está no Drive do personagem: os áudios (de qual fala e quem gravou), as fotos, a voz da
// ElevenLabs e o convite. O que a pessoa gravou pelo convite entra aqui como "salva" (☁ só no Drive).

let sincronizando = false;
const ultimaSincronia = {};
const NA_FILA = ['pendente', 'erro', 'enviando'];
const maisNovo = (drive, aqui) => !aqui || drive > aqui + 5000; // 5 s de folga entre o que a ponte disse e o Drive

async function sincronizar(p, o) {
  o = o || {};
  if (convidado || !p || !p.slug || !estado.ajustes.ponte || sincronizando) return null;
  if (o.seNaoFez && Date.now() - (ultimaSincronia[p.id] || 0) < 60000) return null;
  sincronizando = true;
  ultimaSincronia[p.id] = Date.now();
  try {
    const r = await ponte('sincronizar', { slug: p.slug, personagem: p.nome.trim() || p.slug });
    const chegou = await adotarDoDrive(p, r);
    if (p.id === estado.atual) {
      desenharMomentos();
      desenharFotos();
      desenharConvite();
      desenharVoz();
      desenharSlug();
    }
    desenharRodape();
    return chegou;
  } catch (x) {
    if (!o.silencioso) throw x;
    return null;
  } finally {
    sincronizando = false;
  }
}

async function adotarDoDrive(p, r) {
  let audios = 0;
  let fotos = 0;
  let mudou = false;
  for (const a of r.audios || []) {
    if (a.n > (p.contador[a.momento] || 0)) { p.contador[a.momento] = a.n; mudou = true; }
    const achou = a.fala ? acharFala(p, a.fala) : null;
    if (!achou || NA_FILA.includes(achou.f.estado)) continue; // a daqui ainda vai subir: ela ganha
    const f = achou.f;
    if (f.estado === 'salva' && f.arquivo === a.arquivo && (!f.salvaEm || !maisNovo(a.modificado, f.salvaEm))) {
      // O mesmo áudio (ou um de antes da marca, sem a hora guardada aqui): só anota o que faltava.
      if (!f.salvaEm) f.salvaEm = a.modificado;
      if (a.url) f.url = a.url;
      if (!f.origem) f.origem = a.origem || 'app';
      continue;
    }
    // Áudio novo no Drive para esta fala (a pessoa gravou pelo convite, ou outro celular): o daqui fica velho.
    await apagarAudio(chaveDaFala(f)).catch(() => {});
    Object.assign(f, {
      n: a.n, arquivo: a.arquivo, ext: a.arquivo.split('.').pop(), url: a.url || '', estado: 'salva', erro: '',
      origem: a.origem || 'app', salvaEm: a.modificado, fixa: true,
    });
    audios++;
  }
  for (const ang of ANGULOS) {
    const d = (r.fotos || {})[ang.id];
    const foto = p.fotos[ang.id];
    if (!d || (foto && foto.estado !== 'salva')) continue; // a daqui ainda não foi: ela ganha
    if (foto && foto.arquivo === d.arquivo && (!foto.modificado || !maisNovo(d.modificado, foto.modificado))) {
      foto.url = d.url || foto.url;
      if (!foto.modificado) foto.modificado = d.modificado;
      continue;
    }
    const chave = chaveFoto(p.id, ang.id);
    await apagarAudio(chave).catch(() => {});
    if (urlsFotos.has(chave)) { URL.revokeObjectURL(urlsFotos.get(chave)); urlsFotos.delete(chave); }
    p.fotos[ang.id] = {
      arquivo: d.arquivo, tipo: '', tamanho: d.tamanho || 0, versao: (foto && foto.versao) || 0, estado: 'salva', erro: '',
      progresso: 0, sessao: '', sessaoVersao: 0, url: d.url || '', largura: 0, altura: 0, modificado: d.modificado,
    };
    fotos++;
  }
  if (r.pasta) p.pasta = r.pasta;
  p.voz = r.voz || null;
  if (r.convite && (!p.convite || p.convite.codigo !== r.convite)) {
    // Convite criado em outro celular: este passa a mostrar o link (e só manda falas novas quando você mexer).
    p.convite = { codigo: r.convite, criado: Date.now(), enviado: JSON.stringify(dadosDoConvite(p)), erro: '' };
  } else if (!r.convite && p.convite) {
    delete p.convite; // cancelado em outro lugar
  }
  guardar(true);
  if ((audios || mudou) && p.nome.trim()) {
    // O resumo <slug>_falas.txt no Drive passa a listar o que chegou.
    ponte('resumo', { slug: p.slug, personagem: p.nome.trim(), resumo: resumo(p) }).catch(() => {});
  }
  return { audios, fotos };
}

function textoDoQueChegou(c) {
  const partes = [c.audios ? `${c.audios} áudio${c.audios > 1 ? 's' : ''}` : '', c.fotos ? `${c.fotos} foto${c.fotos > 1 ? 's' : ''}` : '']
    .filter(Boolean);
  return partes.length ? `Chegou: ${partes.join(' e ')} (☁ no Drive).` : 'Nada novo no Drive.';
}

async function verOQueChegou(botao) {
  const p = atual();
  if (botao) botao.disabled = true;
  statusConvite('Olhando o Drive…');
  try {
    const c = await sincronizar(p);
    statusConvite(c ? textoDoQueChegou(c) : 'Já está olhando o Drive; tente de novo em instantes.', c && (c.audios || c.fotos) ? 'bom' : '');
  } catch (x) {
    statusConvite(x.message, 'erro');
  } finally {
    if (botao) botao.disabled = false;
  }
}

// ------------------------------------------------------------------ modo convite (o celular de quem foi convidado)

let abrindoConvite = false;
let ultimaAbertura = 0;

async function abrirConvite(o) {
  o = o || {};
  if (!convidado || abrindoConvite || document.documentElement.classList.contains('convite-cancelado')) return;
  if (o.seNaoFez && Date.now() - ultimaAbertura < 30000) return;
  abrindoConvite = true;
  ultimaAbertura = Date.now();
  const st = $('bv-status');
  if (!atual().slug) { st.className = 'status'; st.textContent = 'Carregando as falas…'; }
  try {
    const r = await ponte('conviteAbrir', {});
    const p = atual();
    p.nome = r.nome;
    p.slug = r.slug;
    let perdidas = 0;
    for (const m of MOMENTOS) {
      const velhas = p.falas[m.id] || [];
      const novas = [];
      for (const d of r.falas[m.id] || []) {
        const f = velhas.find((x) => x.id === d.id) || { id: d.id, n: null, estado: 'nova', fixa: true };
        f.texto = d.texto;
        if (!NA_FILA.includes(f.estado)) {
          if (d.arquivo) {
            if (f.arquivo !== d.arquivo || (f.salvaEm && maisNovo(d.modificado, f.salvaEm))) {
              await apagarAudio(chaveDaFala(f)).catch(() => {}); // alguém regravou: a daqui ficou velha
            }
            Object.assign(f, { n: d.n, arquivo: d.arquivo, ext: d.arquivo.split('.').pop(), estado: 'salva', erro: '', origem: d.origem, salvaEm: d.modificado });
          } else if (f.estado === 'salva') {
            // Quem te convidou tirou o áudio do Drive: a fala volta a esperar gravação.
            await apagarAudio(chaveDaFala(f)).catch(() => {});
            Object.assign(f, { n: null, arquivo: '', estado: 'nova', erro: '', origem: '', salvaEm: 0 });
          }
        }
        novas.push(f);
      }
      for (const f of velhas) {
        if (novas.includes(f)) continue;
        if (NA_FILA.includes(f.estado)) perdidas++;
        await apagarAudio(chaveDaFala(f)).catch(() => {}); // a fala saiu da lista
      }
      p.falas[m.id] = novas;
      p.contador[m.id] = Math.max(p.contador[m.id] || 0, (r.contador || {})[m.id] || 0);
    }
    for (const ang of ANGULOS) {
      const d = (r.fotos || {})[ang.id];
      const foto = p.fotos[ang.id];
      if (foto && foto.estado !== 'salva') continue; // a daqui ainda não foi
      if (!d) { if (foto) delete p.fotos[ang.id]; continue; }
      if (foto && foto.arquivo === d.arquivo && (!foto.modificado || !maisNovo(d.modificado, foto.modificado))) continue;
      await apagarAudio(chaveFoto(p.id, ang.id)).catch(() => {});
      p.fotos[ang.id] = {
        arquivo: d.arquivo, tipo: '', tamanho: d.tamanho || 0, versao: (foto && foto.versao) || 0, estado: 'salva', erro: '',
        progresso: 0, sessao: '', sessaoVersao: 0, url: '', largura: 0, altura: 0, modificado: d.modificado,
      };
    }
    guardar(true);
    st.className = 'status';
    desenharMomentos();
    desenharFotos();
    desenharRodape();
    desenharBoasVindas();
    if (perdidas) avisar(`${perdidas} gravação(ões) de falas que saíram da lista não vão mais.`, true);
    enviarTudo();
  } catch (x) {
    if (x.conviteInvalido) return;
    st.className = 'status erro';
    st.textContent = x.rede
      ? (atual().slug ? 'Sem internet agora: dá para gravar; vai sozinho quando ela voltar.' : 'Sem internet: abra o link de novo quando tiver internet.')
      : x.message;
  } finally {
    abrindoConvite = false;
  }
}

function desenharBoasVindas() {
  if (!convidado || document.documentElement.classList.contains('convite-cancelado')) return;
  const p = atual();
  document.querySelectorAll('.bv-nome').forEach((b) => { b.textContent = p.nome || 'um lutador'; });
  if (!p.slug) return; // ainda carregando
  $('bv-titulo').textContent = `Falas de ${p.nome}`;
  const st = $('bv-status');
  if (st.classList.contains('erro')) return;
  const falas = MOMENTOS.flatMap((m) => p.falas[m.id] || []);
  const gravadas = falas.filter((f) => f.n).length;
  const fotos = ANGULOS.filter((a) => p.fotos[a.id] && p.fotos[a.id].arquivo).length;
  st.className = 'status' + (gravadas === falas.length && fotos === ANGULOS.length ? ' bom' : '');
  st.textContent = `${gravadas} de ${falas.length} fala${falas.length === 1 ? '' : 's'} gravada${gravadas === 1 ? '' : 's'} · ${fotos} de ${ANGULOS.length} fotos`;
}

function conviteCancelado() {
  document.documentElement.classList.add('convite-cancelado');
  $('boas-vindas').classList.add('cancelado');
  $('bv-titulo').textContent = 'Este convite acabou';
  $('bv-texto').replaceChildren(el('p', {}, 'Este link de convite não vale mais (quem te mandou cancelou ou fez outro). '
    + 'Peça um link novo para a pessoa.'));
  $('bv-status').textContent = '';
}

// ------------------------------------------------------------------ voz (ElevenLabs)
//
// A voz do personagem fica na ponte (VOZ_<slug>): clonada das gravações dele ou escolhida pelo ID. Com ela, cada
// fala ganha "🗣 Voz da IA" (a ElevenLabs fala o texto) e "🔁 Trocar a minha voz" (você grava e ela troca pela
// dele). Sempre dá para ouvir antes; só vai para o Drive o que você escolher. Gasta créditos da ElevenLabs.

const MODELOS = {
  eleven_v4: 'v4', eleven_v3: 'v3', eleven_multilingual_v2: 'Multilingual v2', eleven_flash_v2_5: 'Flash 2.5',
  eleven_voice_changer_v2: 'Voice Changer v2', eleven_multilingual_sts_v2: 'Speech to Speech',
};

function statusVoz(texto, tipo) {
  const st = $('voz-status');
  st.className = 'status' + (tipo ? ' ' + tipo : '');
  st.textContent = texto;
}

function desenharVoz() {
  if (convidado) return;
  const p = atual();
  const corpo = $('voz-corpo');
  const v = p.voz;
  const resumoVoz = $('resumo-voz');
  resumoVoz.textContent = v ? (v.clonada ? 'clonada' : 'da ElevenLabs') : p.voz === null ? 'sem voz' : 'abra para ver';
  resumoVoz.classList.toggle('vazio', !v);
  corpo.replaceChildren();
  if (!p.slug) { corpo.append(el('p', { class: 'dica' }, 'Ponha o nome do personagem primeiro.')); return; }
  if (v) {
    const como = v.clonada
      ? `clonada de ${v.gravacoes || '?'} gravaç${v.gravacoes === 1 ? 'ão' : 'ões'} em ${new Date(v.quando).toLocaleDateString('pt-BR')}`
      : 'uma voz da ElevenLabs, escolhida pelo ID';
    corpo.append(el('p', { class: 'voz-estado' }, 'Voz: ', el('b', {}, v.nome || v.id), ` (${como}).`));
  } else {
    corpo.append(el('p', { class: 'voz-estado' }, p.voz === null
      ? 'Ainda sem voz. Clone a voz dele com as gravações que já estão no Drive (as que ele mesmo gravou pelo convite são as melhores), ou use uma voz da ElevenLabs pelo ID.'
      : 'Olhando a voz dele na ponte…'));
  }
  if (v) {
    const lote = emLote && emLote.p === p;
    corpo.append(el('div', { class: 'voz-botoes' },
      el('button', { class: lote ? 'botao perigo' : 'botao', 'data-acao': 'todas' },
        lote ? '⏹ Parar a voz da IA em todas' : '🗣 Voz da IA em todas as falas sem áudio')));
  }
  corpo.append(el('div', { class: 'voz-botoes' },
    el('button', { class: 'botao', 'data-acao': 'clonar' }, v && v.clonada ? '🧬 Clonar de novo' : '🧬 Clonar a voz dele'),
    el('button', { class: 'botao secundario', 'data-acao': 'id' }, v ? '🆔 Usar outro ID' : '🆔 Usar voz pelo ID'),
    v ? el('button', { class: 'botao perigo', 'data-acao': 'tirar' }, '✕ Tirar a voz') : null));
}

// Muda a voz do personagem: as falas mostram ou escondem os botões de voz.
function vozMudou(p, voz) {
  p.voz = voz;
  guardar(true);
  if (p.id === estado.atual) {
    desenharVoz();
    document.querySelectorAll('#momentos .fala').forEach((div) => {
      const achou = acharFala(p, div.dataset.id);
      if (achou) acertarFala(div, achou.f);
    });
  }
}

async function abrirVoz() {
  const p = atual();
  if (!p.slug || !estado.ajustes.ponte) return;
  try {
    await sincronizar(p);
  } catch (x) {
    statusVoz(x.message, 'erro');
  }
}

let clonarDe = null;

async function abrirClonar() {
  const p = atual();
  if (!estado.ajustes.ponte) { avisar('Ligue a ponte em Ajustes (⚙).', true); return; }
  clonarDe = p;
  const lista = $('cl-lista');
  lista.replaceChildren(el('p', { class: 'dica' }, 'Procurando as gravações dele no Drive…'));
  $('cl-consentimento').checked = false;
  $('cl-status').className = 'status';
  $('cl-status').textContent = '';
  $('cl-clonar').disabled = true;
  $('dlg-clonar').showModal();
  try {
    const r = await ponte('vozClonar', { slug: p.slug, personagem: p.nome.trim() || p.slug, listar: true });
    if (clonarDe !== p) return;
    lista.replaceChildren();
    if (!r.arquivos.length) {
      lista.append(el('p', { class: 'dica' }, 'Ainda não tem gravação dele no Drive. Grave algumas falas (ou mande o convite para ele gravar) primeiro.'));
      return;
    }
    r.arquivos.forEach((a, i) => {
      const quem = a.origem === 'convidado' ? 'ele mesmo, pelo convite' : 'gravada no app';
      lista.append(el('label', { class: 'marcar' },
        el('input', { type: 'checkbox', value: a.arquivo, checked: i < r.maximo }),
        el('span', {}, a.arquivo, ' ', el('small', {}, `${nomeDoMomento(a.momento)} · ${quem} · ${Math.max(1, Math.round(a.tamanho / 1024))} KB`))));
    });
    $('cl-clonar').disabled = false;
  } catch (x) {
    lista.replaceChildren(el('p', { class: 'dica erro' }, x.message));
  }
}

async function clonar() {
  const p = clonarDe;
  const st = $('cl-status');
  const arquivos = [...$('cl-lista').querySelectorAll('input:checked')].map((c) => c.value);
  st.className = 'status erro';
  if (!p || !arquivos.length) { st.textContent = 'Escolha pelo menos uma gravação.'; return; }
  if (arquivos.length > 25) { st.textContent = 'No máximo 25 gravações.'; return; }
  if (!$('cl-consentimento').checked) { st.textContent = 'Marque que a pessoa concordou (sem isso não clona).'; return; }
  $('cl-clonar').disabled = true;
  st.className = 'status';
  st.textContent = 'Clonando a voz na ElevenLabs… (leva alguns segundos)';
  try {
    const r = await ponte('vozClonar', {
      slug: p.slug, personagem: p.nome.trim() || p.slug, arquivos, consentimento: true, tirarRuido: $('cl-ruido').checked,
    });
    $('dlg-clonar').close();
    vozMudou(p, r.voz);
    avisar(r.verificar ? 'Voz clonada, mas a ElevenLabs pede para verificar a voz no site dela antes de usar.'
      : 'Voz clonada! Agora cada fala tem 🗣 Voz da IA e 🔁 Trocar a minha voz.');
  } catch (x) {
    st.className = 'status erro';
    st.textContent = x.message;
    $('cl-clonar').disabled = false;
  }
}

// Voz da IA em todas as falas que ainda não têm áudio, uma por uma, sem a prévia de cada uma (pedido do usuário em
// 21/12/2026: "gere todas as do kankao assim"). Usa o mesmo vozFalar e o mesmo guardarGravacao do 🗣 de cada fala,
// com o modelo e a estabilidade dos Ajustes, então cada uma vai para o Drive como se tivesse tocado em "Usar esta".
// Tocar de novo no botão para depois da fala que está sendo feita. Para no primeiro erro (ex.: créditos acabaram).
let emLote = null; // { p, parar }

function falasSemAudio(p) {
  const lista = [];
  for (const m of MOMENTOS) for (const f of p.falas[m.id] || []) if (f.n == null && (f.texto || '').trim()) lista.push({ m: m.id, f });
  return lista;
}

async function vozEmTodas(p) {
  if (emLote) {
    if (emLote.p === p) { emLote.parar = true; statusVoz('Parando depois da fala que está sendo feita…'); }
    else avisar(`A voz da IA está sendo feita em todas as falas de ${emLote.p.nome}. Espere acabar.`, true);
    return;
  }
  if (gravacao || ditado || !p.voz) return;
  if (!estado.ajustes.ponte) { avisar('A voz da IA usa a ponte: ligue a ponte em Ajustes (⚙).', true); return; }
  if (!navigator.onLine) { avisar('A voz da IA precisa de internet.', true); return; }
  const lista = falasSemAudio(p);
  const nome = p.nome.trim() || p.slug;
  if (!lista.length) { statusVoz(`Todas as falas de ${nome} já têm áudio.`, 'bom'); return; }
  const letras = lista.reduce((soma, x) => soma + x.f.texto.trim().length, 0);
  if (!confirm(`Fazer a voz da IA nas ${lista.length} falas de ${nome} que estão sem áudio?\n\n`
    + `São ${letras} letras: gasta mais ou menos isso de créditos da ElevenLabs. Cada uma vai direto para o Drive, sem `
    + 'ouvir antes (depois dá para ouvir e refazer a que não ficar boa). Toque de novo no botão para parar.')) return;
  emLote = { p, parar: false };
  desenharVoz();
  let feitas = 0;
  let erro = '';
  try {
    for (const { f } of lista) {
      if (emLote.parar) break;
      // Gravou, tirou a fala ou apagou o personagem no meio: pula.
      const achou = acharFala(p, f.id);
      if (!estado.personagens[p.id] || !achou || achou.f.n != null || !achou.f.texto.trim()) continue;
      statusVoz(`🗣 ${nome}: fazendo ${feitas + 1} de ${lista.length} — "${achou.f.texto.trim().slice(0, 60)}"`);
      const aj = estado.ajustes;
      const r = await ponte('vozFalar', { slug: p.slug, texto: achou.f.texto.trim(), modelo: aj.modeloVoz, estabilidade: aj.estabilidade });
      const agora = acharFala(p, f.id);
      if (!estado.personagens[p.id] || !agora || agora.f.n != null) continue;
      if (!(await guardarGravacao(p, agora.m, agora.f, blobDeBase64(r.audio, r.mime), r.mime, 'ia'))) { erro = 'não deu para guardar no aparelho.'; break; }
      feitas++;
    }
  } catch (x) {
    erro = x.message;
  }
  const parou = emLote.parar;
  emLote = null;
  if (p.id === estado.atual) desenharVoz();
  const falta = falasSemAudio(p).length;
  if (erro) statusVoz(`⚠ ${nome}: parou com ${feitas} feita${feitas === 1 ? '' : 's'}: ${erro}${falta ? ` Faltam ${falta}; toque de novo para continuar.` : ''}`, 'erro');
  else statusVoz(`✔ ${nome}: ${feitas} fala${feitas === 1 ? '' : 's'} com a voz da IA${parou && falta ? ` (parou; faltam ${falta})` : ''}. Elas vão para o Drive sozinhas.`, 'bom');
}

async function usarVozPeloId(botao) {
  const p = atual();
  const id = (prompt('Cole o "Voice ID" da voz na ElevenLabs (no site, em Voices, abra a voz e copie o ID):') || '').trim();
  if (!id) return;
  botao.disabled = true;
  statusVoz('Conferindo a voz na ElevenLabs…');
  try {
    const r = await ponte('vozDefinir', { slug: p.slug, voz: id });
    vozMudou(p, r.voz);
    statusVoz(`Pronto: ${r.voz.nome}.`, 'bom');
  } catch (x) {
    statusVoz(x.message, 'erro');
  } finally {
    botao.disabled = false;
  }
}

async function tirarVoz(botao) {
  const p = atual();
  const v = p.voz;
  if (!v) return;
  const pergunta = v.clonada
    ? `Tirar a voz de ${p.nome}? A voz clonada sai também da sua conta da ElevenLabs. Os áudios que já estão no Drive continuam.`
    : `Tirar a voz de ${p.nome}? (A voz continua na ElevenLabs; só deixa de ser a dele aqui.)`;
  if (!confirm(pergunta)) return;
  botao.disabled = true;
  statusVoz('Tirando a voz…');
  try {
    await ponte('vozApagar', { slug: p.slug });
    vozMudou(p, null);
    statusVoz('Voz tirada.', 'bom');
  } catch (x) {
    statusVoz(x.message, 'erro');
    botao.disabled = false;
  }
}

// --------- prévia: ouvir a voz da IA ou a sua voz trocada antes de usar

let previa = null; // { p, m, f, modo: 'ia' | 'troca', original, blob, mime, vez }

function tocar(blob) {
  if (tocando) { tocando.pause(); URL.revokeObjectURL(tocando.src); }
  tocando = new Audio(URL.createObjectURL(blob));
  tocando.play().catch((x) => avisar('Não deu para tocar: ' + x.message, true));
}

function blobDeBase64(b64, tipo) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: tipo });
}

// A sua gravação vira WAV 44,1 kHz mono (16 bits): é o formato que a troca de voz da ElevenLabs sempre aceita.
async function paraWav(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  let som;
  try { som = await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { ctx.close().catch(() => {}); }
  const taxa = 44100;
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(som.duration * taxa)), taxa);
  const fonte = off.createBufferSource();
  fonte.buffer = som;
  fonte.connect(off.destination);
  fonte.start();
  const mono = (await off.startRendering()).getChannelData(0);
  const dv = new DataView(new ArrayBuffer(44 + mono.length * 2));
  const txt = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  txt(0, 'RIFF');
  dv.setUint32(4, 36 + mono.length * 2, true);
  txt(8, 'WAVE');
  txt(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, taxa, true);
  dv.setUint32(28, taxa * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  txt(36, 'data');
  dv.setUint32(40, mono.length * 2, true);
  for (let i = 0; i < mono.length; i++) {
    const v = Math.max(-1, Math.min(1, mono[i]));
    dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([dv], { type: 'audio/wav' });
}

function abrirPrevia(p, m, f, modo, original) {
  previa = { p, m, f, modo, original, blob: null, mime: '', vez: 0 };
  $('pv-momento').textContent = `${p.nome} · ${nomeDoMomento(m)} · ${modo === 'ia' ? 'voz da IA' : 'sua voz trocada pela dele'}`;
  $('pv-texto').textContent = f.texto;
  $('pv-original').hidden = !original;
  $('pv-outra').textContent = modo === 'ia' ? '↻ Outra (gasta créditos)' : '● Gravar de novo';
  $('previa').hidden = false;
}

function fecharPrevia() {
  previa = null;
  $('previa').hidden = true;
  if (tocando) tocando.pause();
}

function botoesPrevia(pronta) {
  $('pv-ouvir').disabled = !pronta;
  $('pv-usar').disabled = !pronta;
  $('pv-outra').disabled = !pronta;
}

async function pedirPrevia() {
  const pv = previa;
  if (!pv) return;
  const vez = ++pv.vez;
  pv.blob = null;
  botoesPrevia(false);
  $('pv-estado').textContent = pv.modo === 'ia' ? 'A ElevenLabs está falando com a voz dele…' : 'A ElevenLabs está trocando a sua voz pela dele…';
  try {
    const aj = estado.ajustes;
    const r = pv.modo === 'ia'
      ? await ponte('vozFalar', { slug: pv.p.slug, texto: pv.f.texto.trim(), modelo: aj.modeloVoz, estabilidade: aj.estabilidade })
      : await ponte('vozTrocar', { slug: pv.p.slug, audio: await base64(pv.original), mime: 'audio/wav' });
    if (previa !== pv || vez !== pv.vez) return; // fechou ou pediu outra
    pv.blob = blobDeBase64(r.audio, r.mime);
    pv.mime = r.mime;
    $('pv-estado').textContent = `Pronta (${MODELOS[r.modelo] || r.modelo}${r.caracteres ? `, ${r.caracteres} letras` : ''}). Ouça e escolha.`;
    botoesPrevia(true);
    tocar(pv.blob);
  } catch (x) {
    if (previa !== pv || vez !== pv.vez) return;
    $('pv-estado').textContent = '⚠ ' + x.message;
    $('pv-outra').disabled = false;
  }
}

function checarVoz(p, f) {
  if (!p.voz) { avisar('Este personagem ainda não tem voz: abra "Voz" e clone a voz dele.', true); return false; }
  if (!f.texto.trim()) { avisar('Escreva a fala antes.', true); return false; }
  if (!estado.ajustes.ponte) { avisar('A voz da IA usa a ponte: ligue a ponte em Ajustes (⚙).', true); return false; }
  if (!navigator.onLine) { avisar('A voz da IA precisa de internet.', true); return false; }
  return true;
}

async function vozDaIA(p, m, f) {
  if (gravacao || ditado || !checarVoz(p, f)) return;
  abrirPrevia(p, m, f, 'ia', null);
  await pedirPrevia();
}

async function trocarMinhaVoz(p, m, f) {
  if (gravacao || ditado || !checarVoz(p, f)) return;
  const r = await gravarNaTela(`${p.nome} · ${nomeDoMomento(m)} · grave com a SUA voz (vira a dele)`, f.texto);
  if (!r) return;
  let wav;
  try {
    wav = await paraWav(r.blob);
  } catch (x) {
    avisar('Não deu para preparar a sua gravação: ' + ((x && x.message) || x), true);
    return;
  }
  abrirPrevia(p, m, f, 'troca', wav);
  await pedirPrevia();
}

async function usarPrevia() {
  const pv = previa;
  if (!pv || !pv.blob) return;
  const achou = acharFala(pv.p, pv.f.id);
  if (!achou) { fecharPrevia(); avisar('Essa fala saiu da lista.', true); return; }
  fecharPrevia();
  if (await guardarGravacao(pv.p, achou.m, achou.f, pv.blob, pv.mime, pv.modo)) {
    avisar(pv.modo === 'ia' ? 'Voz da IA guardada: vai para o Drive.' : 'Voz trocada guardada: vai para o Drive.');
  }
}

// ------------------------------------------------------------------ cópia dos personagens no Drive
//
// Cada aparelho guarda os personagens no próprio navegador. Para abrir os mesmos em outro aparelho (o PC, outro
// celular), o app manda uma cópia de cada um para a ponte (nome, história, falas e o que já está no Drive) e traz
// as cópias que outro aparelho mandou. p.copia = { versao (da ponte), base (a cópia como a ponte tem, em texto),
// mexido (quando mexeu aqui sem a ponte saber) }. Juntar é em três vias, pela base: o que mudou de um lado só
// ganha; mudou dos dois lados, ganha o mais novo. Áudio e foto que ainda não subiram daqui nunca se perdem.

let semCopiaNaPonte = false; // a ponte não tem a cópia (versão < 7): não insiste até testar a ponte de novo
let estadoCopia = ''; // '', 'ok', 'rede', 'velha' ou a mensagem de erro
let esperaCopias = 0;
let esperaPuxar = 0;
let ultimaPuxada = 0;
let ultimaDigitacao = 0;
let filaCopias = Promise.resolve();
const naFilaDasCopias = (fn) => (filaCopias = filaCopias.then(fn, fn));
const copiaAtiva = () => !convidado && !!estado.ajustes.ponte && !semCopiaNaPonte;
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const digitando = () => Date.now() - ultimaDigitacao < 15000 && document.activeElement
  && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
const personagemVazio = (p) => !p.nome.trim() && !(p.historia || '').trim() && !(p.extra || '').trim() && !p.convite
  && !MOMENTOS.some((m) => (p.falas[m.id] || []).length) && !Object.keys(p.fotos || {}).length;
// Áudio ou foto que só existe aqui (ainda não foi para o Drive).
const temCoisaSoAqui = (p) => MOMENTOS.some((m) => (p.falas[m.id] || []).some((f) => NA_FILA.includes(f.estado)))
  || Object.values(p.fotos || {}).some((f) => f.estado !== 'salva');

function gravacaoDaCopia(f) {
  if (f.estado !== 'salva' || !f.arquivo) return null;
  return { n: f.n, arquivo: f.arquivo, ext: f.ext || f.arquivo.split('.').pop(), url: f.url || '', origem: f.origem || 'app', salvaEm: f.salvaEm || 0 };
}

function fotoDaCopia(f) {
  if (!f || f.estado !== 'salva' || !f.arquivo) return null;
  return { arquivo: f.arquivo, tipo: f.tipo || '', tamanho: f.tamanho || 0, url: f.url || '', modificado: f.modificado || 0, largura: f.largura || 0, altura: f.altura || 0 };
}

// O que vai para a ponte: só o que serve em outro aparelho (o estado de cada envio, o erro e o % ficam aqui).
function copiaDe(p) {
  const falas = {};
  for (const m of MOMENTOS) {
    const lista = p.falas[m.id] || [];
    if (lista.length) falas[m.id] = lista.map((f) => ({ id: f.id, texto: f.texto || '', ia: f.ia || '', fixa: !!f.fixa, g: gravacaoDaCopia(f) }));
  }
  const fotos = {};
  for (const a of ANGULOS) {
    const f = fotoDaCopia(p.fotos[a.id]);
    if (f) fotos[a.id] = f;
  }
  const contador = {};
  for (const m of MOMENTOS) if (p.contador[m.id]) contador[m.id] = p.contador[m.id];
  return {
    nome: p.nome || '', slug: p.slug || '', historia: p.historia || '', extra: p.extra || '', pasta: p.pasta || '',
    contador, falas, fotos, voz: p.voz || null, convite: p.convite ? p.convite.codigo : '',
  };
}

// Três vias: base undefined = não há base (os dois lados nunca se viram).
function escolher(base, aqui, la, laGanha) {
  if (igual(aqui, la)) return aqui;
  if (base !== undefined && igual(aqui, base)) return la;
  if (base !== undefined && igual(la, base)) return aqui;
  return laGanha ? la : aqui;
}

async function juntarFala(f, fl, fb, laGanha) {
  const textos = (x) => ({ texto: x.texto || '', ia: x.ia || '', fixa: !!x.fixa });
  Object.assign(f, escolher(fb ? textos(fb) : undefined, textos(f), textos(fl), laGanha));
  if (NA_FILA.includes(f.estado)) return; // a gravação daqui ainda vai subir: ela ganha
  const aqui = gravacaoDaCopia(f);
  // Mudou a gravação dos dois lados: fica a mais nova (apagada do Drive conta como mais velha).
  const laMaisNova = !!fl.g && (!aqui || (fl.g.salvaEm || 0) > (aqui.salvaEm || 0));
  const g = escolher(fb ? fb.g : undefined, aqui, fl.g, laMaisNova);
  if (igual(g, aqui)) return;
  if (g && aqui && g.arquivo === aqui.arquivo && !maisNovo(g.salvaEm, aqui.salvaEm)) {
    Object.assign(f, { url: g.url || f.url, origem: g.origem, salvaEm: g.salvaEm || f.salvaEm }); // o mesmo áudio
    return;
  }
  await apagarAudio(chaveDaFala(f)).catch(() => {}); // o áudio daqui ficou velho
  if (g) Object.assign(f, { n: g.n, arquivo: g.arquivo, ext: g.ext, url: g.url, origem: g.origem, salvaEm: g.salvaEm, estado: 'salva', erro: '', fixa: true });
  else Object.assign(f, { n: null, arquivo: '', url: '', origem: '', salvaEm: 0, estado: 'nova', erro: '' });
}

function falaDaCopia(fl) {
  const g = fl.g;
  return Object.assign({ id: fl.id, texto: fl.texto || '', ia: fl.ia || '', fixa: !!fl.fixa, erro: '' }, g
    ? { n: g.n, arquivo: g.arquivo, ext: g.ext, url: g.url, origem: g.origem, salvaEm: g.salvaEm, estado: 'salva' }
    : { n: null, estado: 'nova' });
}

// Junta em p (mexendo nos mesmos objetos: um envio no meio continua valendo) a cópia "la" que veio da ponte.
async function juntarCopia(p, la, base, laGanha) {
  const aqui = copiaDe(p);
  const b = base || {};
  const daBase = (k) => (base ? b[k] : undefined);
  for (const k of ['nome', 'slug', 'historia', 'extra']) p[k] = escolher(daBase(k), aqui[k], la[k] || '', laGanha);
  if (la.pasta) p.pasta = la.pasta;
  for (const m of MOMENTOS) {
    const n = Math.max(p.contador[m.id] || 0, (la.contador || {})[m.id] || 0);
    if (n) p.contador[m.id] = n;
  }
  p.voz = escolher(daBase('voz'), aqui.voz, la.voz || null, laGanha) || null;
  // Falas: as duas listas, menos as que um lado tirou (estavam na base e sumiram de um lado). Se o outro lado mexeu
  // nela depois (gravou, mudou o texto), quem mexeu ganha de quem tirou.
  const naBase = new Map();
  const mexeu = (f, fb) => !igual({ texto: f.texto || '', g: f.g || null }, { texto: fb.texto || '', g: fb.g || null });
  for (const lista of Object.values(b.falas || {})) for (const f of lista) naBase.set(f.id, f);
  const la_ = new Set();
  for (const lista of Object.values(la.falas || {})) for (const f of lista) la_.add(f.id);
  for (const m of MOMENTOS) {
    const nova = [];
    const vistas = new Set();
    for (const fl of (la.falas || {})[m.id] || []) {
      const achou = acharFala(p, fl.id);
      if (achou) {
        await juntarFala(achou.f, fl, naBase.get(fl.id), laGanha);
        nova.push(achou.f);
      } else if (base && naBase.has(fl.id) && !mexeu(fl, naBase.get(fl.id))) {
        continue; // tirada aqui
      } else {
        nova.push(falaDaCopia(fl)); // nova de lá
      }
      vistas.add(fl.id);
    }
    for (const f of p.falas[m.id] || []) {
      if (vistas.has(f.id) || la_.has(f.id)) continue;
      const fb = naBase.get(f.id);
      if (!NA_FILA.includes(f.estado) && base && fb && !mexeu({ texto: f.texto, g: gravacaoDaCopia(f) }, fb)) {
        await apagarAudio(chaveDaFala(f)).catch(() => {}); // tirada lá
        continue;
      }
      nova.push(f); // nova daqui (ou com áudio que ainda vai subir daqui)
    }
    if (nova.length) p.falas[m.id] = nova;
    else delete p.falas[m.id];
  }
  // Fotos: a que ainda não subiu daqui ganha; senão, três vias (mudou dos dois lados: a mais nova).
  for (const a of ANGULOS) {
    const foto = p.fotos[a.id];
    if (foto && foto.estado !== 'salva') continue;
    const daqui = fotoDaCopia(foto);
    const dela = (la.fotos || {})[a.id] || null;
    const laMaisNova = !!dela && (!daqui || (dela.modificado || 0) > (daqui.modificado || 0));
    const d = escolher(base ? (b.fotos || {})[a.id] || null : undefined, daqui, dela, laMaisNova);
    if (igual(d, daqui)) continue;
    if (d && daqui && d.arquivo === daqui.arquivo && !maisNovo(d.modificado, daqui.modificado)) {
      foto.url = d.url || foto.url; // a mesma foto
      continue;
    }
    const chave = chaveFoto(p.id, a.id);
    await apagarAudio(chave).catch(() => {});
    if (urlsFotos.has(chave)) { URL.revokeObjectURL(urlsFotos.get(chave)); urlsFotos.delete(chave); }
    if (!d) { delete p.fotos[a.id]; continue; }
    p.fotos[a.id] = {
      arquivo: d.arquivo, tipo: d.tipo, tamanho: d.tamanho, versao: (foto && foto.versao) || 0, estado: 'salva', erro: '',
      progresso: 0, sessao: '', sessaoVersao: 0, url: d.url, largura: d.largura, altura: d.altura, modificado: d.modificado,
    };
  }
  const convite = escolher(daBase('convite'), aqui.convite, la.convite || '', laGanha);
  if (!convite) delete p.convite;
  else if (!p.convite || p.convite.codigo !== convite) {
    // O link foi criado no outro aparelho: este mostra o link (e manda as falas ao convite quando você mexer).
    p.convite = { codigo: convite, criado: Date.now(), enviado: JSON.stringify(dadosDoConvite(p)), erro: '' };
  }
}

// Tira o personagem deste aparelho (o que já está no Drive fica lá).
async function tirarDaqui(p) {
  for (const m of MOMENTOS) for (const f of p.falas[m.id] || []) await apagarAudio(chaveDaFala(f)).catch(() => {});
  for (const a of ANGULOS) await apagarAudio(chaveFoto(p.id, a.id)).catch(() => {});
  delete estado.personagens[p.id];
  if (!estado.personagens[estado.atual]) {
    const ids = Object.keys(estado.personagens);
    estado.atual = ids.length ? ids[0] : novoPersonagem(estado).id;
  }
}

// c: a cópia que veio da ponte ({ id, versao, alterado, dados } ou { id, versao, apagado }).
async function adotarCopia(p, c) {
  if (c.apagado) {
    if (temCoisaSoAqui(p)) {
      // Apagado no outro aparelho, mas aqui tem áudio ou foto que ainda não subiu: fica, e volta para lá.
      p.copia = { versao: c.versao, base: '', mexido: Date.now() };
      return 'ficou';
    }
    await tirarDaqui(p);
    return 'apagado';
  }
  let base = null;
  try { base = p.copia && p.copia.base ? JSON.parse(p.copia.base) : null; } catch (x) { base = null; }
  const mexido = (p.copia && p.copia.mexido) || 0;
  await juntarCopia(p, c.dados, base, !mexido || (c.alterado || 0) >= mexido);
  const texto = JSON.stringify(c.dados);
  p.copia = { versao: c.versao, base: texto, mexido: JSON.stringify(copiaDe(p)) === texto ? 0 : (mexido || Date.now()) };
  return 'juntou';
}

function vigiarCopias(jaJa) {
  if (!copiaAtiva()) return;
  clearTimeout(esperaCopias);
  esperaCopias = setTimeout(() => naFilaDasCopias(mandarCopias), jaJa ? 0 : 3000);
}

function erroDaCopia(x) {
  if (x.message === PONTE_VELHA || /Ação desconhecida/.test(x.message)) {
    semCopiaNaPonte = true;
    estadoCopia = 'velha';
  } else {
    estadoCopia = x.rede ? 'rede' : x.message;
  }
}

async function mandarCopias() {
  if (!copiaAtiva()) return;
  const lista = Object.values(estado.personagens).filter((p) => p.copia || !personagemVazio(p));
  // Primeiro anota quando cada um mudou (mesmo sem internet: na hora de juntar, ganha o mais novo).
  const mudados = lista.filter((p) => {
    const texto = JSON.stringify(copiaDe(p));
    if (p.copia && texto === p.copia.base) {
      p.copia.mexido = 0;
      return false;
    }
    p.copia = p.copia || { versao: 0, base: '', mexido: 0 };
    if (!p.copia.mexido) p.copia.mexido = Date.now();
    return true;
  });
  const apagar = Object.keys(estado.copiasApagar || {});
  if (!mudados.length && !apagar.length) {
    if (estadoCopia !== 'velha') estadoCopia = 'ok';
    desenharRodape();
    return;
  }
  try {
    for (const id of apagar) {
      await ponte('copiaApagar', { id });
      delete estado.copiasApagar[id];
      guardar();
    }
    for (const p of mudados) {
      for (let vez = 0; vez < 3; vez++) {
        if (!estado.personagens[p.id]) break; // apagado enquanto mandava
        const dados = copiaDe(p);
        const texto = JSON.stringify(dados);
        if (texto === p.copia.base) break;
        const r = await ponte('copiaSalvar', { id: p.id, base: p.copia.versao || 0, alterado: p.copia.mexido || Date.now(), dados });
        if (!estado.personagens[p.id]) break;
        if (r.conflito) {
          // Outro aparelho mandou antes: junta com o de lá e manda de novo.
          const era = estado.atual === p.id;
          const res = await adotarCopia(p, r.atual);
          guardar(true);
          if (res === 'apagado') { avisar(`"${p.nome.trim() || '(sem nome)'}" foi apagado em outro aparelho.`); desenharTudo(); break; }
          if (era) redesenharAtual();
          continue;
        }
        p.copia.versao = r.versao;
        p.copia.base = texto;
        p.copia.mexido = JSON.stringify(copiaDe(p)) === texto ? 0 : Date.now();
        guardar();
      }
    }
    estadoCopia = 'ok';
  } catch (x) {
    erroDaCopia(x);
  }
  desenharRodape();
}

// Traz o que outro aparelho mudou. o.seNaoFez: no máximo a cada 45 s (ao voltar para o app, a internet voltar…).
function puxarCopias(o) {
  o = o || {};
  if (!copiaAtiva()) return Promise.resolve();
  if (o.seNaoFez && Date.now() - ultimaPuxada < 45000) return Promise.resolve();
  if (ocupado || gravacao || previa || ditado || digitando() || document.querySelector('dialog[open]')) {
    // Gerando, gravando ou escrevendo: deixa para daqui a pouco, para não mexer na tela no meio.
    clearTimeout(esperaPuxar);
    esperaPuxar = setTimeout(() => puxarCopias(), 10000);
    return Promise.resolve();
  }
  ultimaPuxada = Date.now();
  return naFilaDasCopias(puxarAgora);
}

async function puxarAgora() {
  if (!copiaAtiva()) return;
  const conhecidas = {};
  for (const p of Object.values(estado.personagens)) if (p.copia && p.copia.versao) conhecidas[p.id] = p.copia.versao;
  let r;
  try {
    r = await ponte('copiaVer', { conhecidas });
  } catch (x) {
    erroDaCopia(x);
    desenharRodape();
    return;
  }
  const soVazios = Object.values(estado.personagens).every((p) => !p.copia && personagemVazio(p));
  const atualAntes = estado.atual;
  const chegaram = [];
  const apagados = [];
  let mudouAtual = false;
  for (const c of r.copias || []) {
    if ((estado.copiasApagar || {})[c.id]) continue; // apagado aqui: ainda vai avisar a ponte
    const p = estado.personagens[c.id];
    if (!p) {
      if (c.apagado) continue;
      const novo = { id: c.id, nome: '', slug: '', historia: '', extra: '', falas: {}, contador: {}, fotos: {}, pasta: '' };
      await juntarCopia(novo, c.dados, null, true);
      novo.copia = { versao: c.versao, base: JSON.stringify(c.dados), mexido: 0 };
      estado.personagens[c.id] = novo;
      chegaram.push(novo.nome.trim() || '(sem nome)');
      continue;
    }
    const antes = JSON.stringify(copiaDe(p));
    const nome = p.nome.trim() || '(sem nome)';
    const res = await adotarCopia(p, c);
    if (res === 'apagado') apagados.push(nome);
    else if (JSON.stringify(copiaDe(p)) !== antes) {
      chegaram.push(p.nome.trim() || '(sem nome)');
      if (p.id === estado.atual) mudouAtual = true;
    }
  }
  // A cópia sumiu da ponte (alguém mexeu na pasta, ou outra ponte): manda de novo.
  const naPonte = new Set(r.ids || []);
  for (const p of Object.values(estado.personagens)) {
    if (p.copia && p.copia.versao && !naPonte.has(p.id) && !(r.copias || []).some((c) => c.id === p.id)) {
      p.copia = { versao: 0, base: '', mexido: Date.now() };
    }
  }
  // Aparelho novo (só o personagem vazio do começo): fica só com os que chegaram.
  if (soVazios && chegaram.length) {
    for (const p of Object.values(estado.personagens)) if (!p.copia && personagemVazio(p)) delete estado.personagens[p.id];
    estado.atual = Object.keys(estado.personagens)[0];
  }
  if (!estado.personagens[estado.atual]) {
    const ids = Object.keys(estado.personagens);
    estado.atual = ids.length ? ids[0] : novoPersonagem(estado).id;
  }
  estadoCopia = 'ok';
  guardar(true);
  if (estado.atual !== atualAntes) desenharTudo();
  else if (mudouAtual) redesenharAtual();
  else if (chegaram.length || apagados.length) desenharPersonagens();
  desenharRodape();
  const partes = [];
  if (chegaram.length) partes.push(`Chegou de outro aparelho: ${chegaram.join(', ')}.`);
  if (apagados.length) partes.push(`Apagado em outro aparelho: ${apagados.join(', ')}.`);
  if (partes.length) avisar(partes.join(' '));
  vigiarCopias(true);
}

// Redesenha o personagem da tela sem fechar as sanfonas nem mexer no campo em que você está escrevendo.
function redesenharAtual() {
  const p = atual();
  desenharPersonagens();
  if (document.activeElement !== $('nome')) $('nome').value = p.nome;
  if (document.activeElement !== $('historia')) $('historia').value = p.historia;
  if (document.activeElement !== $('extra')) $('extra').value = p.extra || '';
  desenharResumoHistoria();
  desenharSlug();
  desenharFotos();
  desenharConvite();
  desenharVoz();
  desenharMomentos();
  desenharRodape();
}

function textoDaCopia() {
  if (convidado || !estado.ajustes.ponte) return '';
  if (estadoCopia === 'velha') return ' ☁ Para abrir estes personagens em outro aparelho, a ponte precisa da versão 7 (⚙ > Testar ponte).';
  const esperando = Object.values(estado.personagens).some((p) => p.copia && p.copia.base !== JSON.stringify(copiaDe(p)))
    || Object.keys(estado.copiasApagar || {}).length > 0
    || Object.values(estado.personagens).some((p) => !p.copia && !personagemVazio(p));
  if (estadoCopia === 'rede' && esperando) return ' 📱 A cópia dos personagens vai para o Drive quando a internet voltar.';
  if (estadoCopia && estadoCopia !== 'ok' && estadoCopia !== 'rede') return ` ⚠ Cópia dos personagens no Drive: ${estadoCopia}`;
  if (esperando) return ' ⏳ Mandando a cópia dos personagens para o Drive…';
  return estadoCopia === 'ok' ? ' ☁ Cópia dos personagens no Drive em dia (abra o app em outro aparelho, com a mesma ponte, para ver).' : '';
}

// ------------------------------------------------------------------ ditado (nome e história por voz)

async function ditar(botao) {
  const campo = $(botao.dataset.campo);
  if (ditado) {
    if (ditado.botao !== botao) return;
    const g = ditado;
    ditado = null;
    clearTimeout(g.limite);
    botao.classList.remove('ouvindo');
    botao.classList.add('pensando');
    botao.textContent = '…';
    try {
      const r = await g.parar();
      if (r.duracao < 0.5) throw new Error('Não deu para ouvir nada.');
      const j = await ponte('transcrever', { audio: await base64(r.blob), mime: r.mime });
      if (!j.texto) throw new Error('Não entendi nada. Tente de novo mais perto do celular.');
      if (campo.id === 'nome') campo.value = j.texto.replace(/[.!?]+$/, '');
      else campo.value = (campo.value.trim() ? campo.value.trim() + ' ' : '') + j.texto;
      campo.dispatchEvent(new Event('input'));
    } catch (x) {
      avisar(x.message, true);
    } finally {
      botao.classList.remove('pensando');
      botao.textContent = '🎤';
    }
    return;
  }
  if (gravacao) return;
  if (!estado.ajustes.ponte) {
    avisar('O 🎤 do app usa a ponte. Sem ela, use o microfone do teclado do celular.', true);
    return;
  }
  try {
    const g = await comecarGravacao(null);
    g.botao = botao;
    g.limite = setTimeout(() => { if (ditado === g) botao.click(); }, DITADO_MAX_S * 1000);
    ditado = g;
    botao.classList.add('ouvindo');
    botao.textContent = '■';
    avisar('Pode falar. Toque no ■ quando terminar.');
  } catch (x) {
    avisar(erroMicrofone(x), true);
  }
}

// ------------------------------------------------------------------ ajustes

function nomeDaIA(ia) {
  return ia === 'claude' ? 'Claude' : 'Grok';
}

function abrirAjustes() {
  const a = estado.ajustes;
  $('aj-ponte').value = a.ponte;
  $('aj-senha').value = a.senha;
  $('aj-modelo-grok').value = a.modeloGrok;
  $('aj-esforco').value = a.esforco;
  $('aj-quantas').value = String(a.quantas);
  $('aj-filtro').checked = !!a.filtro;
  $('aj-modelo-voz').value = a.modeloVoz;
  $('aj-estabilidade').value = String(a.estabilidade);
  $('aj-status').textContent = '';
  $('dlg-ajustes').showModal();
}

function ajustesDoFormulario() {
  return Object.assign({}, estado.ajustes, {
    ponte: $('aj-ponte').value.trim(),
    senha: $('aj-senha').value,
    modeloGrok: $('aj-modelo-grok').value,
    esforco: $('aj-esforco').value,
    quantas: parseInt($('aj-quantas').value, 10) || 4,
    filtro: $('aj-filtro').checked,
    modeloVoz: $('aj-modelo-voz').value || 'eleven_v4',
    estabilidade: parseFloat($('aj-estabilidade').value),
  });
}

async function testarPonte() {
  const st = $('aj-status');
  st.className = 'status';
  st.textContent = 'Testando…';
  try {
    const r = await ponte('testar', {}, ajustesDoFormulario());
    const ias = [
      r.grok ? 'Grok ✓' : 'Grok ✗ (sem XAI_KEY)',
      r.claude ? 'Claude ✓' : 'Claude ✗ (sem ANTHROPIC_KEY)',
      r.ditado ? 'Ditado ✓' : 'Ditado ✗ (sem GROQ_KEY)',
      r.eleven ? 'ElevenLabs ✓' : 'ElevenLabs ✗ (sem ELEVEN_KEY)',
    ];
    estado.ajustes.versaoPonte = r.versao || 0;
    guardar(true);
    if ((r.versao || 0) >= 7) { semCopiaNaPonte = false; estadoCopia = ''; }
    st.className = 'status bom';
    st.textContent = `Ponte ok (versão ${r.versao}). ${ias.join(' · ')}. A pasta "${PASTA_RAIZ}" está no seu Drive.`;
    if ((r.versao || 0) < VERSAO_PONTE) {
      st.className = 'status erro';
      const v = r.versao || 0;
      const falta = v < 3 ? 'fotos, falas do especial, apagar do Drive, convite, voz e a cópia dos personagens'
        : v < 4 ? 'o apagar do Drive, o convite, a voz e a cópia dos personagens'
          : v < 6 ? 'o convite, a voz da ElevenLabs e a cópia dos personagens'
            : 'a cópia dos personagens no Drive (para abrir em outro aparelho)';
      st.textContent += ` Sem ${falta}: ${PONTE_VELHA}`;
    }
  } catch (x) {
    st.className = 'status erro';
    st.textContent = x.message;
    if (x.rede && navigator.onLine) st.textContent += ' Se a internet estiver boa, confira o link (termina em /exec) e se a implantação é para "Qualquer pessoa".';
  }
}

// Link de configuração: ...#ponte=<link>&senha=<senha> (o que vem depois do # não sai do celular).
function lerLinkDeConfiguracao() {
  if (!location.hash.includes('ponte=')) return;
  const q = new URLSearchParams(location.hash.slice(1));
  if (q.get('ponte')) estado.ajustes.ponte = q.get('ponte').trim();
  if (q.get('senha')) estado.ajustes.senha = q.get('senha');
  guardar(true);
  history.replaceState(null, '', location.pathname + location.search);
  avisar('Ponte configurada. Toque em ⚙ > Testar ponte para conferir.');
}

// ------------------------------------------------------------------ eventos

function ligar() {
  $('bt-ajustes').onclick = abrirAjustes;
  $('bt-abrir-ajustes').onclick = abrirAjustes;
  $('bt-testar').onclick = testarPonte;
  $('dlg-ajustes').addEventListener('close', () => {
    if ($('dlg-ajustes').returnValue !== 'salvar') return;
    estado.ajustes = ajustesDoFormulario();
    guardar(true);
    $('aviso-ponte').hidden = !!estado.ajustes.ponte;
    avisar('Ajustes salvos.');
    enviarTudo();
    semCopiaNaPonte = false; // talvez a ponte nova: tenta a cópia de novo
    estadoCopia = '';
    puxarCopias();
  });

  $('aj-versao').textContent = 'Versão do app: ' + VERSAO_APP;
  $('bt-corrigir').onclick = () => {
    const st = $('corrigir-status');
    const r = corrigirFalas($('corrigir-texto').value);
    st.className = 'status ' + (r.mudou || r.iguais ? 'bom' : 'erro');
    st.textContent = !r.mudou && !r.iguais && !r.faltou.length ? 'Nada para corrigir: cole uma fala por linha, como "tata_inicio_2 | o texto certo".'
      : `${r.mudou} texto${r.mudou === 1 ? '' : 's'} corrigido${r.mudou === 1 ? '' : 's'}`
        + (r.iguais ? `, ${r.iguais} já estava${r.iguais === 1 ? '' : 'm'} certo${r.iguais === 1 ? '' : 's'}` : '')
        + (r.faltou.length ? `. Não achei neste aparelho: ${r.faltou.slice(0, 8).join(', ')}${r.faltou.length > 8 ? '…' : ''}` : '') + '.';
    if (r.mudou) $('corrigir-texto').value = '';
  };

  $('bt-sair-convite').onclick = () => {
    const p = atual();
    const presos = MOMENTOS.flatMap((m) => p.falas[m.id] || []).filter((f) => NA_FILA.includes(f.estado)).length
      + Object.values(p.fotos || {}).filter((f) => f.estado !== 'salva').length;
    let pergunta = 'Sair do modo convite? Para voltar, abra o link do convite de novo.';
    if (presos) pergunta += `\n\n${presos} gravação(ões)/foto(s) ainda não foram: ficam guardadas aqui e vão quando você abrir o link de novo.`;
    if (!confirm(pergunta)) return;
    localStorage.removeItem(MODO);
    location.reload();
  };

  $('sel-personagem').onchange = (e) => {
    estado.atual = e.target.value;
    guardar(true);
    desenharTudo();
    if (atual().convite) sincronizar(atual(), { silencioso: true, seNaoFez: true });
  };

  // Convite: criar, copiar, mandar, ver o que chegou e cancelar.
  $('convite').addEventListener('toggle', () => {
    if (!$('convite').open || !atual().convite) return;
    sincronizar(atual(), { silencioso: true, seNaoFez: true }).then((c) => { if (c) statusConvite(textoDoQueChegou(c), c.audios || c.fotos ? 'bom' : ''); });
  });
  $('convite-corpo').addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo) return;
    const acao = alvo.dataset.acao;
    if (acao === 'criar') criarConvite(alvo);
    else if (acao === 'copiar') copiarConvite();
    else if (acao === 'mandar') {
      const p = atual();
      navigator.share({ title: 'Fatal Kombate', text: `Grave as falas de ${p.nome.trim() || p.slug} para o Fatal Kombate:`, url: linkDoConvite(p) })
        .catch(() => {});
    } else if (acao === 'chegou') verOQueChegou(alvo);
    else if (acao === 'cancelar') cancelarConvite(alvo);
  });
  $('convite-corpo').addEventListener('focusin', (e) => { if (e.target.classList.contains('convite-link')) e.target.select(); });

  // Voz da ElevenLabs.
  $('voz').addEventListener('toggle', () => { if ($('voz').open) abrirVoz(); });
  $('voz-corpo').addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo) return;
    if (alvo.dataset.acao === 'clonar') abrirClonar();
    else if (alvo.dataset.acao === 'id') usarVozPeloId(alvo);
    else if (alvo.dataset.acao === 'tirar') tirarVoz(alvo);
    else if (alvo.dataset.acao === 'todas') vozEmTodas(atual());
  });
  $('form-clonar').addEventListener('submit', (e) => {
    if (!e.submitter || e.submitter.value !== 'clonar') return;
    e.preventDefault(); // fica aberto enquanto clona
    clonar();
  });
  $('dlg-clonar').addEventListener('close', () => { clonarDe = null; });
  $('pv-ouvir').onclick = () => { if (previa && previa.blob) tocar(previa.blob); };
  $('pv-original').onclick = () => { if (previa && previa.original) tocar(previa.original); };
  $('pv-usar').onclick = usarPrevia;
  $('pv-descartar').onclick = fecharPrevia;
  $('pv-outra').onclick = () => {
    const pv = previa;
    if (!pv) return;
    if (pv.modo === 'ia') { pedirPrevia(); return; }
    fecharPrevia();
    trocarMinhaVoz(pv.p, pv.m, pv.f);
  };
  $('bt-novo').onclick = () => {
    novoPersonagem(estado);
    guardar(true);
    desenharTudo();
    $('status-gerar').textContent = '';
    $('nome').focus();
  };
  // Apagar o personagem do app (feito por engano, ou que não vai mais ser usado). O que já foi para o Drive fica lá.
  $('bt-apagar-personagem').onclick = async () => {
    const p = atual();
    const nome = p.nome.trim() || '(sem nome)';
    const falas = MOMENTOS.flatMap((m) => p.falas[m.id] || []);
    const fotos = Object.values(p.fotos || {});
    const presas = falas.filter((f) => ['pendente', 'erro', 'enviando'].includes(f.estado)).length;
    const fotosPresas = fotos.filter((f) => f.estado !== 'salva').length;
    const noDrive = falas.filter((f) => f.estado === 'salva').length + fotos.filter((f) => f.estado === 'salva').length;
    const vazio = !p.nome.trim() && !(p.historia || '').trim() && !falas.length && !fotos.length;
    let pergunta;
    if (vazio) {
      pergunta = 'Apagar este personagem vazio?';
    } else {
      pergunta = `Apagar "${nome}" do app? O texto das falas e a história somem deste celular.`;
      if (presas) pergunta += `\n\nATENÇÃO: ${presas} áudio(s) ainda NÃO foram para o Drive e vão se perder.`;
      if (fotosPresas) pergunta += `\n\nATENÇÃO: ${fotosPresas} foto(s) ainda NÃO foram para o Drive e vão se perder.`;
      if (noDrive) pergunta += `\n\n${noDrive} áudio(s)/foto(s) que já estão no Drive continuam lá (para tirar de lá também, use antes o 🗑 de cada um).`;
    }
    if (p.convite) pergunta += '\n\nO link de convite dele é cancelado (quem tiver o link não grava mais).';
    const tinhaCopia = !!(p.copia && p.copia.versao);
    if (tinhaCopia) pergunta += '\n\nEle sai também dos outros aparelhos em que você abre o app (a cópia dele no Drive vai para a lixeira).';
    if (!confirm(pergunta)) return;
    if (p.convite) {
      try {
        await ponte('conviteCancelar', { codigo: p.convite.codigo, slug: p.slug });
      } catch (x) {
        if (!confirm(`Não deu para cancelar o link de convite agora (${x.message}).\n\nApagar assim mesmo? O link continua valendo até você criar outro convite para ${nome}.`)) return;
      }
    }
    await tirarDaqui(p);
    if (tinhaCopia) estado.copiasApagar[p.id] = true; // os outros aparelhos tiram também
    guardar(true);
    vigiarCopias(true);
    desenharTudo();
    avisar(vazio ? 'Personagem apagado.' : `"${nome}" foi apagado do app.`);
  };

  $('nome').addEventListener('input', (e) => {
    const p = atual();
    p.nome = e.target.value;
    if (!temGravacao(p)) p.slug = paraSlug(p.nome);
    guardar();
    desenharSlug();
    desenharVoz();
    const o = $('sel-personagem').selectedOptions[0];
    if (o) o.textContent = p.nome || '(sem nome)';
    document.querySelectorAll('.momento .quando').forEach((q, i) => {
      const m = MOMENTOS[i];
      q.textContent = `${m.quando} · ${m.dica} · arquivos ${p.slug || '…'}_${m.id}_N`;
    });
  });
  $('historia').addEventListener('input', (e) => { atual().historia = e.target.value; guardar(); desenharResumoHistoria(); });
  $('extra').addEventListener('input', (e) => { atual().extra = e.target.value; guardar(); });

  document.querySelectorAll('.mic').forEach((b) => { b.onclick = () => ditar(b); });
  document.querySelectorAll('.ia').forEach((b) => {
    b.onclick = () => { estado.ajustes.ia = b.dataset.ia; guardar(true); desenharIA(); };
  });
  $('bt-gerar').onclick = () => gerar(null, 'trocar');
  $('pendentes').onclick = () => { if ($('pendentes').dataset.acao) reenviarJa(); };

  // Fotos: "Câmera" abre o app de câmera do celular (com a resolução que estiver configurada nele, ex.: 200 MP);
  // "Galeria" escolhe uma foto já tirada.
  $('fotos-grade').addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo) return;
    const angulo = alvo.closest('.foto').dataset.a;
    const acao = alvo.dataset.acao;
    const p = atual();
    if (acao === 'camera' || acao === 'galeria') {
      if (!p.slug) {
        if (convidado) { avisar('Espere o convite carregar (na primeira vez precisa de internet).', true); return; }
        avisar('Ponha o nome do personagem antes das fotos.', true);
        $('nome').focus();
        return;
      }
      const entrada = $(acao === 'camera' ? 'in-camera' : 'in-galeria');
      entrada.value = '';
      entrada.dataset.angulo = angulo;
      entrada.dataset.pid = p.id;
      entrada.click();
    } else if (acao === 'enviar') {
      enviarFoto(p, angulo);
    } else if (acao === 'excluir') {
      excluirFoto(p, angulo);
    } else if (acao === 'apagar-drive') {
      apagarFotoDoDrive(p, angulo, alvo);
    } else if (acao === 'trazer') {
      trazerFoto(p, angulo);
    } else if (acao === 'abrir') {
      // Foto que está no celular: abre grande para conferir. Só no Drive: abre lá.
      if (verFoto(p, angulo)) return;
      const f = p.fotos[angulo];
      if (f && f.estado === 'salva' && f.url) window.open(f.url, '_blank', 'noopener');
    }
  });
  for (const id of ['in-camera', 'in-galeria']) {
    $(id).addEventListener('change', (e) => {
      const arq = e.target.files && e.target.files[0];
      if (arq) receberFoto(e.target.dataset.pid, e.target.dataset.angulo, arq);
    });
  }

  const caixa = $('momentos');
  caixa.addEventListener('input', (e) => {
    if (!e.target.classList.contains('texto')) return;
    const achou = acharFala(atual(), e.target.closest('.fala').dataset.id);
    if (!achou) return;
    achou.f.texto = e.target.value;
    achou.f.fixa = true;
    autoAltura(e.target);
    guardar();
  });
  caixa.addEventListener('click', async (e) => {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo) return;
    const acao = alvo.dataset.acao;
    const sec = alvo.closest('.momento');
    const m = sec && sec.dataset.m;
    const div = alvo.closest('.fala');
    const p = atual();
    if (acao === 'trocar' || acao === 'mais') return gerar([m], acao);
    if (acao === 'minha') {
      if (!checarPersonagem()) return;
      const f = { id: novoId(), texto: '', ia: 'minha', n: null, estado: 'nova', fixa: true };
      (p.falas[m] = p.falas[m] || []).push(f);
      guardar(true);
      desenharMomentos();
      const ta = document.querySelector(`.fala[data-id="${f.id}"] .texto`);
      if (ta) ta.focus();
      return;
    }
    if (!div) return;
    const achou = acharFala(p, div.dataset.id);
    if (!achou) return;
    const { f, lista, i } = achou;
    if (acao === 'gravar') return gravarFala(f.id);
    if (acao === 'voz-ia') return vozDaIA(p, achou.m, f);
    if (acao === 'voz-trocar') return trocarMinhaVoz(p, achou.m, f);
    if (acao === 'texto-antes') {
      const antes = f.antes;
      delete f.antes;
      mudarTexto(f, antes);
      guardar(true);
      return mandarResumo(p);
    }
    if (acao === 'reenviar') return reenviarJa();
    if (acao === 'apagar-drive') return apagarFalaDoDrive(p, achou.m, f, alvo);
    if (acao === 'ouvir') {
      const a = await lerAudio(chaveDaFala(f));
      if (!a) {
        if (f.url) window.open(f.url, '_blank', 'noopener');
        else if (convidado) avisar('Esta fala já foi gravada e está com quem te convidou. Se quiser, grave de novo.');
        else avisar('O áudio não está neste celular.', true);
        return;
      }
      tocar(a.blob);
      return;
    }
    if (acao === 'tirar') {
      if (f.n) {
        const noDrive = f.estado === 'salva';
        const pergunta = noDrive
          ? `Tirar esta fala da lista? O áudio ${f.arquivo} continua no Drive.`
          : `Tirar esta fala? O áudio ${f.arquivo} ainda NÃO foi para o Drive e vai se perder.`;
        if (!confirm(pergunta)) return;
      }
      lista.splice(i, 1);
      await apagarAudio(chaveDaFala(f)).catch(() => {});
      guardar(true);
      desenharMomentos();
      desenharRodape();
    }
  });

  window.addEventListener('online', () => {
    desenharRodape();
    reenviarJa();
    if (convidado) abrirConvite({ seNaoFez: true });
    else { puxarCopias({ seNaoFez: true }); vigiarCopias(true); }
  });
  document.addEventListener('input', () => { ultimaDigitacao = Date.now(); }, true);
  window.addEventListener('offline', desenharRodape);
  // Voltou para o app (estava em outro app ou com a tela apagada): tenta mandar o que ficou e vê o que mudou.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    enviarTudo();
    if (convidado) abrirConvite({ seNaoFez: true });
    else {
      if (atual().convite) sincronizar(atual(), { silencioso: true, seNaoFez: true });
      puxarCopias({ seNaoFez: true });
    }
  });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    instalar = e;
    if ($('bt-instalar')) return;
    const b = el('button', { id: 'bt-instalar', class: 'botao' }, 'Instalar no celular');
    b.onclick = async () => {
      if (!instalar) return;
      instalar.prompt();
      await instalar.userChoice.catch(() => {});
      instalar = null;
      b.remove();
    };
    document.querySelector('.rodape .linha').prepend(b);
  });
}

// ------------------------------------------------------------------ começo

function comecar() {
  if (!convidado) lerLinkDeConfiguracao();
  // Se o app fechou no meio de um envio, a fala volta para a fila.
  for (const p of Object.values(estado.personagens)) {
    for (const m of MOMENTOS) for (const f of p.falas[m.id] || []) if (f.estado === 'enviando') f.estado = 'pendente';
    for (const f of Object.values(p.fotos)) if (f.estado === 'enviando') f.estado = 'pendente';
  }
  guardar(true);
  // Pede ao Android para não apagar o que o app guarda (áudios e fotos esperando o Drive) quando falta espaço.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  ligar();
  desenharTudo();
  lerQueTemNoCelular().then(() => { desenharMomentos(); desenharFotos(); desenharRodape(); });
  enviarTudo();
  if (linkDeConviteRuim) avisar('Esse link de convite está incompleto. Peça o link de novo para quem te mandou.', true);
  if (convidado) abrirConvite();
  else {
    if (atual().convite) sincronizar(atual(), { silencioso: true });
    // Traz o que mudou em outro aparelho e manda a cópia do que mudou aqui; com o app aberto, olha a cada minuto.
    puxarCopias();
    setInterval(() => { if (document.visibilityState === 'visible') puxarCopias({ seNaoFez: true }); }, 60000);
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.search.includes('sw=1'))) cuidarDaVersao();
}

// Versão nova publicada: o app aberto (ou só minimizado no celular) ficava na velha até alguém recarregar. Agora
// ele procura ao abrir, ao voltar para ele e a cada 5 min, e recarrega sozinho quando ninguém está no meio de algo.
function cuidarDaVersao() {
  const sw = navigator.serviceWorker;
  const jaTinha = !!sw.controller; // na primeira vez não há versão velha para trocar
  let trocando = false;
  sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const procurar = () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', procurar);
    setInterval(procurar, 300000);
    procurar();
  }).catch(() => {});
  sw.addEventListener('controllerchange', () => {
    if (!jaTinha || trocando) return;
    trocando = true;
    const tentar = () => {
      if (noMeioDeAlgo()) { setTimeout(tentar, 2000); return; }
      guardar(true);
      location.reload();
    };
    tentar();
  });
}

function noMeioDeAlgo() {
  const foco = document.activeElement;
  return !!(gravacao || ditado || ocupado || enviando || enviandoFotos || ouvindo || emLote || document.querySelector('dialog[open]')
    || !$('gravador').hidden || !$('previa').hidden || (foco && /^(INPUT|TEXTAREA|SELECT)$/.test(foco.tagName)));
}

comecar();
