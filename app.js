'use strict';

// Fatal Kombate - Falas: monta as falas de um lutador novo com a IA e grava cada uma no celular.
// Tudo que é segredo (chaves das IAs) e o Google Drive ficam na "ponte" (ponte/Codigo.gs, Apps Script).

const MOMENTOS = [
  { id: 'inicio', nome: 'Início', quando: 'Apresentação, quando ele entra na luta', dica: 'até uns 5 s' },
  { id: 'acerta', nome: 'Acerta', quando: 'Quando acerta um golpe forte (tapão, agarrão, especial)', dica: 'curtinha, 1–2 s' },
  { id: 'apanha', nome: 'Apanha', quando: 'Quando apanha', dica: 'grito ou xingamento curto' },
  { id: 'arremessado', nome: 'Arremessado', quando: 'Pego pelo pé e jogado longe', dica: 'até uns 3 s' },
  { id: 'vitoria', nome: 'Vitória', quando: 'Quando ganha a luta', dica: 'até uns 5 s' },
  { id: 'derrota', nome: 'Derrota', quando: 'Quando perde a luta', dica: 'até uns 5 s' },
];
const CHAVE = 'fk-falas-v1';
const PASTA_RAIZ = 'Fatal Kombate - Falas';
const ESPERA = ['Chamando o garçom…', 'Servindo a 1ª dose…', 'Enchendo o copinho…', 'Pedindo a saideira…', 'VIRA! VIRA! VIRA!'];
const DITADO_MAX_S = 180;
const FALA_MAX_S = 30;

const $ = (id) => document.getElementById(id);
let estado = carregar();
let ocupado = false;
let ditado = null;
let tocando = null;
let instalar = null;

// ------------------------------------------------------------------ estado guardado no celular

function carregar() {
  let e = {};
  try { e = JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch (x) { e = {}; }
  e.ajustes = Object.assign({
    ponte: '', senha: '', ia: 'grok', modeloGrok: 'grok-4.7', esforco: 'low', quantas: 4, filtro: true,
  }, e.ajustes || {});
  if (e.ajustes.ia !== 'claude') e.ajustes.ia = 'grok'; // a primeira versão usava o Groq para gerar
  delete e.ajustes.modeloGroq;
  e.personagens = e.personagens || {};
  if (!e.atual || !e.personagens[e.atual]) {
    const ids = Object.keys(e.personagens);
    e.atual = ids.length ? ids[0] : novoPersonagem(e).id;
  }
  return e;
}

let esperaGuardar = 0;
function guardar(jaJa) {
  clearTimeout(esperaGuardar);
  const f = () => localStorage.setItem(CHAVE, JSON.stringify(estado));
  if (jaJa) f(); else esperaGuardar = setTimeout(f, 300);
}

function novoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function novoPersonagem(e) {
  const p = { id: novoId(), nome: '', slug: '', historia: '', extra: '', falas: {}, contador: {}, pasta: '' };
  e.personagens[p.id] = p;
  e.atual = p.id;
  return p;
}

const atual = () => estado.personagens[estado.atual];
const temGravacao = (p) => MOMENTOS.some((m) => (p.falas[m.id] || []).some((f) => f.n));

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
const guardarAudio = (id, dados) => mexerAudio('readwrite', (s) => s.put(dados, id));
const lerAudio = (id) => mexerAudio('readonly', (s) => s.get(id));
const apagarAudio = (id) => mexerAudio('readwrite', (s) => s.delete(id));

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
  try {
    // Corpo em texto puro: o navegador não faz a consulta prévia (CORS), que o Apps Script não atende.
    r = await fetch(url, { method: 'POST', body: JSON.stringify(Object.assign({ acao, senha }, dados)), signal: ctl.signal });
  } catch (x) {
    if (x.name === 'AbortError') throw new Error('A ponte demorou demais. Tente de novo.');
    if (!navigator.onLine) throw new Error('Sem internet.');
    throw new Error('Não deu para falar com a ponte. Confira o link (termina em /exec) e se a implantação é para "Qualquer pessoa".');
  } finally {
    clearTimeout(tempo);
  }
  const texto = await r.text();
  let j;
  try { j = JSON.parse(texto); } catch (x) {
    throw new Error('A ponte respondeu algo estranho (' + r.status + '). Confira o link e a implantação.');
  }
  if (!j.ok) throw new Error(j.erro || 'Erro na ponte.');
  return j;
}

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
  desenharMomentos();
  desenharRodape();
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
  $('extra').value = p.extra || '';
  desenharSlug();
}

function desenharSlug() {
  const p = atual();
  $('slug').textContent = p.slug
    ? `Arquivos: ${p.slug}_<momento>_1.webm… · Drive: ${PASTA_RAIZ}/${p.nome || p.slug}` +
      (temGravacao(p) ? ' (nome dos arquivos fixo: já tem áudio gravado)' : '')
    : 'Ponha o nome para ver como os arquivos vão se chamar.';
}

function desenharIA() {
  for (const b of document.querySelectorAll('.ia')) {
    b.setAttribute('aria-checked', String(b.dataset.ia === estado.ajustes.ia));
  }
}

function desenharMomentos() {
  const p = atual();
  const caixa = $('momentos');
  caixa.replaceChildren();
  for (const m of MOMENTOS) {
    const falas = p.falas[m.id] || [];
    const lista = el('div', { class: 'lista' });
    if (!falas.length) lista.append(el('p', { class: 'dica' }, 'Nenhuma fala ainda.'));
    for (const f of falas) lista.append(elFala(f));
    caixa.append(el('section', { class: 'cartao momento', 'data-m': m.id },
      el('h2', {}, m.nome),
      el('p', { class: 'quando' }, `${m.quando} · ${m.dica} · arquivos ${p.slug || '…'}_${m.id}_N`),
      lista,
      el('div', { class: 'acoes-momento' },
        el('button', { class: 'botao secundario', 'data-acao': 'trocar' }, '↻ Trocar'),
        el('button', { class: 'botao secundario', 'data-acao': 'mais' }, '+ Mais'),
        el('button', { class: 'botao secundario', 'data-acao': 'minha' }, '✎ Minha fala'))));
  }
  requestAnimationFrame(() => document.querySelectorAll('.fala .texto').forEach(autoAltura));
}

function elFala(f) {
  const ta = el('textarea', { class: 'texto', rows: 1, 'aria-label': 'Texto da fala', placeholder: 'Escreva a fala' });
  ta.value = f.texto;
  const div = el('div', { class: 'fala', 'data-id': f.id },
    ta,
    el('div', { class: 'acoes' },
      el('button', { class: 'gravar', 'data-acao': 'gravar' }),
      el('button', { class: 'ouvir', 'data-acao': 'ouvir', 'aria-label': 'Ouvir' }, '▶'),
      el('button', { class: 'tirar', 'data-acao': 'tirar', 'aria-label': 'Tirar da lista' }, '✕')),
    el('div', { class: 'estado' }));
  acertarFala(div, f);
  return div;
}

function acertarFala(div, f) {
  div.classList.toggle('salva', f.estado === 'salva');
  div.querySelector('.gravar').textContent = f.n ? '● Regravar' : '● Gravar';
  div.querySelector('.ouvir').hidden = !f.n;
  const est = div.querySelector('.estado');
  est.replaceChildren();
  est.className = 'estado';
  delete est.dataset.acao;
  if (f.ia) est.append(el('span', { class: 'etiqueta' }, f.ia === 'minha' ? 'sua' : f.ia));
  if (f.estado === 'salva') {
    est.classList.add('bom');
    est.append('☁ No Drive: ' + f.arquivo);
  } else if (f.estado === 'pendente') {
    est.append('⏳ Esperando para ir ao Drive: ' + f.arquivo);
  } else if (f.estado === 'enviando') {
    est.append('⇪ Enviando ' + f.arquivo + '…');
  } else if (f.estado === 'erro') {
    est.classList.add('erro');
    est.dataset.acao = 'reenviar';
    est.append('⚠ ' + f.arquivo + ' não foi para o Drive: ' + (f.erro || '') + ' Toque aqui para tentar de novo.');
  }
}

function redesenharFala(f) {
  const div = document.querySelector(`.fala[data-id="${f.id}"]`);
  if (div) acertarFala(div, f);
}

function desenharRodape() {
  const p = atual();
  const link = $('link-pasta');
  link.hidden = !p.pasta;
  if (p.pasta) link.href = p.pasta;
  let n = 0;
  for (const q of Object.values(estado.personagens)) {
    for (const m of MOMENTOS) for (const f of q.falas[m.id] || []) if (f.estado === 'pendente' || f.estado === 'erro') n++;
  }
  const pend = $('pendentes');
  pend.textContent = n ? `${n} áudio(s) esperando para ir ao Drive. Toque aqui para enviar agora.` : 'Tudo que foi gravado já está no Drive.';
  pend.classList.toggle('erro', n > 0);
  pend.dataset.acao = n ? 'reenviar' : '';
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
  if (!p.historia.trim()) { avisar('Conte a história dele (pode falar no 🎤).', true); $('historia').focus(); return null; }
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

async function gravarFala(id) {
  const p = atual();
  const achou = acharFala(p, id);
  if (!achou || gravacao || ditado) return;
  const { m, f } = achou;
  if (!p.slug) { avisar('Ponha o nome do personagem antes de gravar.', true); return; }
  if (!f.texto.trim()) { avisar('Escreva a fala antes de gravar.', true); return; }
  if (!estado.ajustes.ponte) avisar('A ponte não está ligada: o áudio fica no celular até você ligar.', true);

  const tela = $('gravador');
  const parar = $('gr-parar');
  const tempo = $('gr-tempo');
  const nivel = $('gr-nivel');
  $('gr-momento').textContent = `${p.nome} · ${MOMENTOS.find((x) => x.id === m).nome}`;
  $('gr-texto').textContent = f.texto;
  tempo.textContent = 'Preparando o microfone…';
  tempo.classList.remove('gravando');
  nivel.style.width = '0';
  parar.disabled = true;
  tela.hidden = false;

  let relogio = 0;
  const sair = () => {
    clearInterval(relogio);
    tela.hidden = true;
    gravacao = null;
    $('gr-cancelar').onclick = null;
    parar.onclick = null;
  };
  $('gr-cancelar').onclick = () => {
    if (gravacao && gravacao.cancelar) gravacao.cancelar();
    sair();
  };

  try {
    gravacao = {};
    const g = await comecarGravacao((pico) => { nivel.style.width = Math.min(100, pico * 140) + '%'; });
    if (tela.hidden) { g.cancelar(); return; } // cancelou enquanto o microfone abria
    gravacao = g;
  } catch (x) {
    sair();
    avisar(erroMicrofone(x), true);
    return;
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const g = gravacao;
  tempo.classList.add('gravando');
  parar.disabled = false;
  relogio = setInterval(() => {
    const s = (performance.now() - g.inicio) / 1000;
    tempo.textContent = `● GRAVANDO ${s.toFixed(1)} s`;
    if (s >= FALA_MAX_S) parar.click();
  }, 100);

  parar.onclick = async () => {
    parar.disabled = true;
    const r = await g.parar();
    sair();
    if (r.duracao < 0.4 || r.blob.size < 800) { avisar('Ficou curto demais. Grave de novo.', true); return; }
    if (f.n == null) {
      p.contador[m] = (p.contador[m] || 0) + 1;
      f.n = p.contador[m];
    }
    f.ext = extensao(r.mime);
    f.arquivo = `${p.slug}_${m}_${f.n}.${f.ext}`;
    f.fixa = true;
    f.estado = 'pendente';
    f.erro = '';
    f.versao = (f.versao || 0) + 1;
    await guardarAudio(f.id, { blob: r.blob, mime: r.mime, versao: f.versao });
    guardar(true);
    redesenharFala(f);
    desenharSlug();
    desenharRodape();
    enviarPendentes();
  };
}

// ------------------------------------------------------------------ mandar para o Drive

function resumo(p) {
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
    for (const f of falas) linhas.push(`${f.n ? f.arquivo : '(sem áudio)'}  ${f.texto}`);
  }
  return linhas.join('\n') + '\n';
}

let enviando = false;
async function enviarPendentes() {
  if (enviando || !estado.ajustes.ponte) { desenharRodape(); return; }
  enviando = true;
  try {
    for (let volta = 0; volta < 5; volta++) {
      let algum = false;
      for (const p of Object.values(estado.personagens)) {
        for (const m of MOMENTOS) {
          for (const f of p.falas[m.id] || []) {
            if (f.estado !== 'pendente' && f.estado !== 'erro') continue;
            const audio = await lerAudio(f.id);
            if (!audio) { f.estado = 'erro'; f.erro = 'o áudio sumiu do celular, grave de novo.'; redesenharFala(f); continue; }
            algum = true;
            f.estado = 'enviando';
            redesenharFala(f);
            try {
              const r = await ponte('salvar', {
                personagem: p.nome.trim() || p.slug, slug: p.slug, arquivo: f.arquivo, mime: audio.mime,
                momento: m.id, texto: f.texto, audio: await base64(audio.blob), resumo: resumo(p),
              });
              f.url = r.url;
              p.pasta = r.pasta;
              // Regravou enquanto enviava: manda a versão nova na próxima volta.
              f.estado = (f.versao || 0) === (audio.versao || 0) ? 'salva' : 'pendente';
              f.erro = '';
            } catch (x) {
              f.estado = 'erro';
              f.erro = x.message;
            }
            guardar(true);
            redesenharFala(f);
            desenharRodape();
            if (!navigator.onLine) return;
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
    ];
    st.className = 'status bom';
    st.textContent = `Ponte ok (versão ${r.versao}). ${ias.join(' · ')}. A pasta "${PASTA_RAIZ}" está no seu Drive.`;
  } catch (x) {
    st.className = 'status erro';
    st.textContent = x.message;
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
    enviarPendentes();
  });

  $('sel-personagem').onchange = (e) => {
    estado.atual = e.target.value;
    guardar(true);
    desenharTudo();
  };
  $('bt-novo').onclick = () => {
    novoPersonagem(estado);
    guardar(true);
    desenharTudo();
    $('status-gerar').textContent = '';
    $('nome').focus();
  };
  $('bt-apagar-personagem').onclick = async () => {
    const p = atual();
    const falas = MOMENTOS.flatMap((m) => p.falas[m.id] || []);
    const presas = falas.filter((f) => f.estado === 'pendente' || f.estado === 'erro').length;
    let pergunta = `Tirar "${p.nome || '(sem nome)'}" deste celular? O que já está no Drive continua lá.`;
    if (presas) pergunta += `\n\nATENÇÃO: ${presas} áudio(s) ainda não foram para o Drive e vão se perder.`;
    if (!confirm(pergunta)) return;
    for (const f of falas) await apagarAudio(f.id).catch(() => {});
    delete estado.personagens[p.id];
    const ids = Object.keys(estado.personagens);
    estado.atual = ids.length ? ids[0] : novoPersonagem(estado).id;
    guardar(true);
    desenharTudo();
  };

  $('nome').addEventListener('input', (e) => {
    const p = atual();
    p.nome = e.target.value;
    if (!temGravacao(p)) p.slug = paraSlug(p.nome);
    guardar();
    desenharSlug();
    const o = $('sel-personagem').selectedOptions[0];
    if (o) o.textContent = p.nome || '(sem nome)';
    document.querySelectorAll('.momento .quando').forEach((q, i) => {
      const m = MOMENTOS[i];
      q.textContent = `${m.quando} · ${m.dica} · arquivos ${p.slug || '…'}_${m.id}_N`;
    });
  });
  $('historia').addEventListener('input', (e) => { atual().historia = e.target.value; guardar(); });
  $('extra').addEventListener('input', (e) => { atual().extra = e.target.value; guardar(); });

  document.querySelectorAll('.mic').forEach((b) => { b.onclick = () => ditar(b); });
  document.querySelectorAll('.ia').forEach((b) => {
    b.onclick = () => { estado.ajustes.ia = b.dataset.ia; guardar(true); desenharIA(); };
  });
  $('bt-gerar').onclick = () => gerar(null, 'trocar');
  $('pendentes').onclick = () => { if ($('pendentes').dataset.acao) enviarPendentes(); };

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
    if (acao === 'reenviar') return enviarPendentes();
    if (acao === 'ouvir') {
      const a = await lerAudio(f.id);
      if (!a) {
        if (f.url) window.open(f.url, '_blank', 'noopener');
        else avisar('O áudio não está neste celular.', true);
        return;
      }
      if (tocando) { tocando.pause(); URL.revokeObjectURL(tocando.src); }
      tocando = new Audio(URL.createObjectURL(a.blob));
      tocando.play().catch((x) => avisar('Não deu para tocar: ' + x.message, true));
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
      await apagarAudio(f.id).catch(() => {});
      guardar(true);
      desenharMomentos();
      desenharRodape();
    }
  });

  window.addEventListener('online', enviarPendentes);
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
  lerLinkDeConfiguracao();
  // Se o app fechou no meio de um envio, a fala volta para a fila.
  for (const p of Object.values(estado.personagens)) {
    for (const m of MOMENTOS) for (const f of p.falas[m.id] || []) if (f.estado === 'enviando') f.estado = 'pendente';
  }
  guardar(true);
  ligar();
  desenharTudo();
  enviarPendentes();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

comecar();
