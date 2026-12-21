/**
 * Ponte do app "Fatal Kombate - Falas".
 *
 * Fica na SUA conta Google (script.google.com) e faz o que um site estático não pode:
 *   - guarda as chaves das IAs (nas Propriedades do script, nunca no app nem no GitHub);
 *   - pede as falas para a IA (Grok, da xAI, ou Claude, da Anthropic);
 *   - transcreve o ditado (Whisper, no Groq: outra empresa, com "q");
 *   - salva os áudios no seu Google Drive, em "Fatal Kombate - Falas/<Personagem>/";
 *   - recebe as fotos do lutador (frente, esquerda, direita e trás) em "<Personagem>/Fotos/";
 *   - tira do Drive o áudio ou a foto que você mandar apagar no app (vai para a lixeira do Drive);
 *   - entrega ao PC o que está no Drive (ferramentas/baixar_do_drive.mjs), para baixar sozinho;
 *   - atende o link de CONVITE: a própria pessoa grava as falas e tira as fotos de UM personagem, sem a senha;
 *   - fala com a ElevenLabs: clona a voz da pessoa, fala a fala com a voz dela e troca a sua voz pela dela;
 *   - guarda uma CÓPIA de cada personagem do app (nome, história, falas) para abrir em outro aparelho.
 *
 * Propriedades do script (Configurações do projeto > Propriedades do script):
 *   SENHA          a senha que você digita no app (obrigatória)
 *   XAI_KEY        chave do Grok (xAI) para gerar falas pelo Grok
 *   ANTHROPIC_KEY  chave do Claude para gerar falas pelo Claude
 *   GROQ_KEY       chave do Groq, só para o ditado (🎤 do nome e da história)
 *   ELEVEN_KEY     chave da ElevenLabs, para a voz (clonar, falar com a voz dele e trocar a voz)
 * A ponte mesma guarda ali: PASTA_*, CONVITE_* (os convites), VOZ_* (a voz de cada personagem) e COPIA_INDICE
 * (a versão da cópia de cada personagem, que fica em "Fatal Kombate - Falas/_Cópia do app/").
 *
 * Implantar: Implantar > Nova implantação > App da Web > Executar como: Eu >
 * Quem pode acessar: Qualquer pessoa. O link termina em /exec.
 * Depois de mudar este código: Implantar > Gerenciar implantações > lápis > Versão: Nova versão
 * (assim o link continua o mesmo).
 */

var VERSAO = 7;
var PASTA_RAIZ_NOME = 'Fatal Kombate - Falas';
var PASTA_FOTOS_NOME = 'Fotos';
var MOMENTOS = ['inicio', 'acerta', 'especial', 'apanha', 'arremessado', 'vitoria', 'derrota'];
var ANGULOS = ['frente', 'esquerda', 'direita', 'tras'];
var URL_ENVIO_DRIVE = 'https://www.googleapis.com/upload/drive/v3/files';
var FOTO_MAX_MB = 300;
var URL_ARQUIVOS_DRIVE = 'https://www.googleapis.com/drive/v3/files/';
var PEDACO_BAIXAR = 8 * 1024 * 1024; // o PC baixa em pedaços deste tamanho (o base64 aumenta um terço)
var MODELOS_GROK = ['grok-4.7', 'grok-4.3'];
var MODELO_CLAUDE = 'claude-opus-5-5';
var MODELO_WHISPER = 'whisper-large-v3-turbo';
var AUDIO_EXT = '(webm|ogg|m4a|mp4|wav|mp3)';
// Quem fez cada áudio (vai na descrição do arquivo no Drive): app = gravado no celular do dono,
// convidado = pela própria pessoa no link de convite, ia = voz da ElevenLabs, troca = voz trocada pela ElevenLabs.
var ORIGENS = ['app', 'convidado', 'ia', 'troca'];
var URL_ELEVEN = 'https://api.elevenlabs.io/v1/';
var MODELOS_VOZ = ['eleven_v4', 'eleven_v3', 'eleven_multilingual_v2', 'eleven_flash_v2_5'];
var MODELO_VOZ_RESERVA = 'eleven_multilingual_v2';
var MODELO_TROCA = 'eleven_voice_changer_v2';
var SAIDA_VOZ = 'mp3_44100_128';
var CLONAR_MAX = 25; // gravações mandadas para clonar (o ideal é 1 a 2 minutos no total)
var COPIA_PASTA_NOME = '_Cópia do app'; // não é personagem: o listar (o PC) pula ela
var COPIA_MAX = 5 * 1024 * 1024; // um personagem não chega nem perto disto (são só textos)
var CONVITE_PEDACO = 8000; // cada Propriedade guarda até 9 KB: as falas do convite vão em pedaços

var SISTEMA = [
  'Você escreve falas para o Fatal Kombate, um jogo de luta de zoeira entre amigos brasileiros.',
  'Os lutadores são os próprios amigos, e cada um grava as falas com a própria voz, no celular, numa mesa de bar.',
  '',
  'O tom é SEMPRE baixaria de boteco: palavrão pesado (porra, caralho, puta que pariu, filho da puta,',
  'vai se fuder, arrombado, cuzão, desgraçado), cachaça, cerveja, ressaca, zoeira e gíria.',
  'É brincadeira combinada entre eles: ninguém se ofende.',
  '',
  'Regras:',
  '- Fala de verdade, do jeito que se fala no bar, em português do Brasil. É o próprio personagem falando, na luta, com o adversário.',
  '- Use a história dele: trabalho, manias, bordões, time, bebida, apelidos, casos. Cada fala puxa uma coisa só; não enfie tudo em todas.',
  '- Bordão do personagem: no máximo em uma ou duas falas no total.',
  '- Falas diferentes entre si (começo, ideia e palavrão diferentes). Não repita as falas que já existem.',
  '- Fácil de falar de primeira, sem frase enrolada. Sem aspas, sem emoji, sem hashtag, sem narração, sem rubrica (nada de *ri*).',
  '- Respeite o tamanho de cada momento: é áudio de jogo, curto.',
  '',
  'Momentos:',
  '- inicio: apresentação, quando ele entra na luta. Se apresenta e provoca o adversário. Até 15 palavras (uns 5 segundos).',
  '- acerta: quando ele acerta um golpe forte. Curtíssima: até 6 palavras.',
  '- especial: quando ele solta o golpe especial, o mais forte dele. Grito de guerra, como quem grita o nome do golpe',
  '  (invente um nome de boteco ligado à história se ela não tiver um). Até 6 palavras (uns 2 segundos).',
  '- apanha: quando ele apanha. Grito ou xingamento de dor: até 4 palavras.',
  '- arremessado: quando é pego pelo pé e jogado longe. Até 8 palavras.',
  '- vitoria: quando ganha a luta. Tira onda do perdedor. Até 15 palavras.',
  '- derrota: quando perde. Reclama, põe a culpa na cachaça, jura vingança. Até 15 palavras.',
  '',
  'Responda só com um objeto JSON, sem nada antes ou depois: para cada momento pedido, uma lista de falas (texto puro).'
].join('\n');


// ---------------------------------------------------------------- entrada

function doGet() {
  return saida({ ok: true, app: 'ponte-falas-fatal-kombate', versao: VERSAO });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (x) {
    return saida({ ok: false, erro: 'Pedido inválido.' });
  }
  var props = PropertiesService.getScriptProperties();
  var senha = props.getProperty('SENHA');
  if (!senha) return saida({ ok: false, erro: 'A ponte está sem SENHA nas Propriedades do script.' });
  // Link de convite: sem a senha, só o que o convite deixa (gravar as falas e mandar as fotos de UM personagem).
  if (req.convite != null) {
    try {
      return saida(comoConvidado(req, props));
    } catch (x) {
      return saida({ ok: false, erro: String((x && x.message) || x) });
    }
  }
  if (String(req.senha || '') !== senha) {
    Utilities.sleep(1500);
    return saida({ ok: false, erro: 'Senha errada.' });
  }
  try {
    switch (req.acao) {
      case 'testar': return saida(testar(props));
      case 'gerar': return saida(gerar(req, props));
      case 'transcrever': return saida(transcrever(req, props));
      case 'salvar': return saida(salvar(req, props));
      case 'fotoIniciar': return saida(fotoIniciar(req, props));
      case 'fotoParte': return saida(fotoParte(req));
      case 'fotoPronta': return saida(fotoPronta(req, props));
      case 'apagar': return saida(apagar(req, props));
      case 'listar': return saida(listar(props));
      case 'baixar': return saida(baixar(req, props));
      case 'conviteCriar': return saida(conviteCriar(req, props));
      case 'conviteAtualizar': return saida(conviteAtualizar(req, props));
      case 'conviteCancelar': return saida(conviteCancelar(req, props));
      case 'sincronizar': return saida(sincronizar(req, props));
      case 'resumo': return saida(gravarResumo(req, props));
      case 'vozVer': return saida({ ok: true, voz: lerVoz(props, slugValido(req.slug)) });
      case 'vozClonar': return saida(vozClonar(req, props));
      case 'vozDefinir': return saida(vozDefinir(req, props));
      case 'vozApagar': return saida(vozApagar(req, props));
      case 'vozFalar': return saida(vozFalar(req, props));
      case 'vozTrocar': return saida(vozTrocar(req, props));
      case 'copiaVer': return saida(copiaVer(req, props));
      case 'copiaSalvar': return saida(copiaSalvar(req, props));
      case 'copiaApagar': return saida(copiaApagar(req, props));
      default: return saida({ ok: false, erro: 'Ação desconhecida: ' + req.acao });
    }
  } catch (x) {
    return saida({ ok: false, erro: String((x && x.message) || x) });
  }
}

function saida(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


// ---------------------------------------------------------------- testar

function testar(props) {
  var raiz = pastaRaiz(props);
  return {
    ok: true,
    versao: VERSAO,
    grok: !!props.getProperty('XAI_KEY'),
    claude: !!props.getProperty('ANTHROPIC_KEY'),
    ditado: !!props.getProperty('GROQ_KEY'),
    eleven: !!props.getProperty('ELEVEN_KEY'),
    pasta: raiz.getUrl()
  };
}


// ---------------------------------------------------------------- gerar falas

function gerar(req, props) {
  var nome = String(req.nome || '').trim();
  var historia = String(req.historia || '').trim();
  if (!nome) throw new Error('Falta o nome do personagem.');
  if (!historia) throw new Error('Falta a história do personagem.');
  var momentos = (req.momentos && req.momentos.length ? req.momentos : MOMENTOS).filter(function (m) {
    return MOMENTOS.indexOf(m) >= 0;
  });
  if (!momentos.length) throw new Error('Nenhum momento pedido.');
  var quantas = Math.min(Math.max(parseInt(req.quantas, 10) || 4, 1), 8);
  var pedido = montarPedido(nome, historia, momentos, quantas, req.jaTem || {}, String(req.extra || '').trim());

  var ia = req.ia === 'claude' ? 'claude' : 'grok';
  var esforco = req.esforco === 'medium' ? 'medium' : 'low';
  var r = ia === 'claude'
    ? chamarClaude(pedido, momentos, esforco, props)
    : chamarGrok(pedido, momentos, req.modeloGrok, esforco, props);
  var texto = r.texto, modelo = r.modelo;
  var bruto = lerJson(texto);
  var falas = {};
  momentos.forEach(function (m) {
    var lista = Array.isArray(bruto[m]) ? bruto[m] : [];
    var vistas = {};
    falas[m] = lista.map(limparFala).filter(function (f) {
      var chave = f.toLowerCase();
      if (!f || vistas[chave]) return false;
      vistas[chave] = true;
      return true;
    }).slice(0, quantas * 2);
  });
  return { ok: true, ia: ia, modelo: modelo, falas: falas };
}

function montarPedido(nome, historia, momentos, quantas, jaTem, extra) {
  var linhas = [
    'Personagem: ' + nome,
    'História: ' + historia,
    '',
    'Momentos pedidos: ' + momentos.join(', '),
    'Quantas falas por momento: ' + quantas
  ];
  var existentes = [];
  momentos.forEach(function (m) {
    var lista = Array.isArray(jaTem[m]) ? jaTem[m] : [];
    lista.slice(0, 30).forEach(function (f) { existentes.push('- ' + m + ': ' + String(f).slice(0, 200)); });
  });
  if (existentes.length) linhas.push('', 'Falas que já existem (não repita nem parecido):', existentes.join('\n'));
  if (extra) linhas.push('', 'Pedido extra de quem está montando as falas: ' + extra.slice(0, 500));
  var exemplo = {};
  momentos.forEach(function (m) { exemplo[m] = ['...']; });
  linhas.push('', 'Formato: ' + JSON.stringify(exemplo));
  return linhas.join('\n');
}

// O formato da resposta: um objeto com uma lista de falas para cada momento pedido.
function esquemaFalas(momentos) {
  var propriedades = {};
  momentos.forEach(function (m) { propriedades[m] = { type: 'array', items: { type: 'string' } }; });
  return { type: 'object', properties: propriedades, required: momentos, additionalProperties: false };
}

// Grok (xAI) pela API "Responses" (https://api.x.ai/v1/responses).
function chamarGrok(pedido, momentos, modeloPedido, esforco, props) {
  var chave = props.getProperty('XAI_KEY');
  if (!chave) throw new Error('A ponte está sem XAI_KEY (a chave do Grok).');
  var modelo = MODELOS_GROK.indexOf(modeloPedido) >= 0 ? modeloPedido : MODELOS_GROK[0];
  var entrada = [{ role: 'system', content: SISTEMA }, { role: 'user', content: pedido }];
  var r = postarGrok({
    model: modelo,
    input: entrada,
    reasoning: { effort: esforco },
    text: { format: { type: 'json_schema', name: 'falas', schema: esquemaFalas(momentos) } },
    store: false
  }, chave);
  // Se a xAI recusar algum campo (a API dela muda), tenta só com o básico: a instrução já pede JSON.
  if (r.getResponseCode() === 400) r = postarGrok({ model: modelo, input: entrada }, chave);
  var codigo = r.getResponseCode();
  if (codigo !== 200) throw new Error(erroHttp('Grok', codigo, r.getContentText()));
  var j = JSON.parse(r.getContentText());
  if (j.status && j.status !== 'completed') throw new Error('A resposta do Grok veio incompleta (' + j.status + '). Tente de novo.');
  return { texto: textoDaResposta(j), modelo: j.model || modelo };
}

function postarGrok(corpo, chave) {
  return UrlFetchApp.fetch('https://api.x.ai/v1/responses', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + chave },
    payload: JSON.stringify(corpo),
    muteHttpExceptions: true
  });
}

function textoDaResposta(j) {
  if (typeof j.output_text === 'string' && j.output_text) return j.output_text;
  var partes = [];
  (j.output || []).forEach(function (item) {
    if (!item || item.type !== 'message') return;
    (item.content || []).forEach(function (c) {
      if (c && typeof c.text === 'string' && (c.type === 'output_text' || c.type === 'text')) partes.push(c.text);
    });
  });
  if (!partes.length && j.choices && j.choices[0] && j.choices[0].message) partes.push(j.choices[0].message.content || '');
  return partes.join('');
}

function chamarClaude(pedido, momentos, esforco, props) {
  var chave = props.getProperty('ANTHROPIC_KEY');
  if (!chave) throw new Error('A ponte está sem ANTHROPIC_KEY (a chave do Claude).');
  var corpo = {
    model: MODELO_CLAUDE,
    max_tokens: 16000,
    fallbacks: 'default',
    output_config: {
      effort: esforco,
      format: { type: 'json_schema', schema: esquemaFalas(momentos) }
    },
    system: SISTEMA,
    messages: [{ role: 'user', content: pedido }]
  };
  var r = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': chave,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    payload: JSON.stringify(corpo),
    muteHttpExceptions: true
  });
  var codigo = r.getResponseCode();
  if (codigo !== 200) throw new Error(erroHttp('Claude', codigo, r.getContentText()));
  var j = JSON.parse(r.getContentText());
  if (j.stop_reason === 'refusal') throw new Error('O Claude não quis escrever essas falas. Tente pelo Grok ou mude a história.');
  if (j.stop_reason === 'max_tokens') throw new Error('A resposta do Claude veio cortada. Tente de novo.');
  var texto = (j.content || []).filter(function (b) { return b.type === 'text'; })
    .map(function (b) { return b.text; }).join('');
  return { texto: texto, modelo: j.model || MODELO_CLAUDE };
}

function erroHttp(quem, codigo, corpo) {
  var msg = '';
  try {
    var j = JSON.parse(corpo);
    msg = typeof j.error === 'string' ? j.error : ((j.error && (j.error.message || j.error.type)) || j.message || '');
  } catch (x) { msg = String(corpo || '').slice(0, 200); }
  msg = String(msg).slice(0, 300);
  if (codigo === 402 || /credit|billing|balance|spending limit/i.test(msg)) return 'O ' + quem + ' está sem crédito: ' + msg;
  if (codigo === 401 || codigo === 403) return 'A chave do ' + quem + ' não foi aceita (' + codigo + '). ' + msg;
  if (codigo === 429) return 'O ' + quem + ' pediu um tempo (limite de uso). Espere um minuto e tente de novo.';
  return quem + ' respondeu ' + codigo + ': ' + msg;
}

function lerJson(texto) {
  var t = String(texto || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t); } catch (x) { /* tenta achar o objeto no meio do texto */ }
  var ini = t.indexOf('{'), fim = t.lastIndexOf('}');
  if (ini >= 0 && fim > ini) {
    try { return JSON.parse(t.slice(ini, fim + 1)); } catch (x2) { /* cai no erro abaixo */ }
  }
  throw new Error('A IA respondeu fora do formato. Tente de novo.');
}

function limparFala(f) {
  return String(f || '').replace(/\s+/g, ' ').replace(/^[\s"'“”‘’\-–•*]+|[\s"'“”‘’]+$/g, '').trim().slice(0, 300);
}


// ---------------------------------------------------------------- transcrever o ditado

function transcrever(req, props) {
  var chave = props.getProperty('GROQ_KEY');
  if (!chave) throw new Error('A ponte está sem GROQ_KEY (o ditado usa o Whisper do Groq).');
  if (!req.audio) throw new Error('Veio sem áudio.');
  var mime = String(req.mime || 'audio/webm');
  var blob = Utilities.newBlob(Utilities.base64Decode(req.audio), mime, 'ditado.' + extensao(mime));
  var r = UrlFetchApp.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + chave },
    payload: {
      file: blob,
      model: MODELO_WHISPER,
      language: 'pt',
      response_format: 'json',
      temperature: '0'
    },
    muteHttpExceptions: true
  });
  var codigo = r.getResponseCode();
  if (codigo !== 200) throw new Error(erroHttp('Groq', codigo, r.getContentText()));
  var j = JSON.parse(r.getContentText());
  return { ok: true, texto: String(j.text || '').trim() };
}

function extensao(mime) {
  mime = String(mime).toLowerCase();
  if (mime.indexOf('webm') >= 0) return 'webm';
  if (mime.indexOf('ogg') >= 0) return 'ogg';
  if (mime.indexOf('mp4') >= 0 || mime.indexOf('m4a') >= 0 || mime.indexOf('aac') >= 0) return 'm4a';
  if (mime.indexOf('wav') >= 0) return 'wav';
  if (mime.indexOf('mpeg') >= 0 || mime.indexOf('mp3') >= 0) return 'mp3';
  return 'webm';
}


// ---------------------------------------------------------------- salvar no Drive

function slugValido(slug) {
  slug = String(slug || '');
  if (!/^[a-z0-9_]+$/.test(slug)) throw new Error('Nome de arquivo do personagem inválido: ' + slug);
  return slug;
}

// Cada áudio salvo leva no começo da descrição do Drive "[fala:<id da fala no app>:<origem>]". Assim a ponte
// sabe de qual fala ele é (o dono e o convidado podem gravar ao mesmo tempo sem um apagar o do outro) e quem
// fez (a clonagem da voz usa só gravação de gente, nunca a que a IA fez).
var MARCA = /^\[fala:([a-z0-9]{4,40}):([a-z]+)\]/;

function marcaDe(arquivo) {
  var m = MARCA.exec(String(arquivo.getDescription() || ''));
  return m ? { fala: m[1], origem: m[2] } : { fala: '', origem: '' };
}

// Os áudios das falas (<slug>_<momento>_<n>.<ext>) que estão na pasta do personagem.
function audiosDaPasta(pasta, slug) {
  var certo = new RegExp('^' + slug + '_(' + MOMENTOS.join('|') + ')_([0-9]+)\\.' + AUDIO_EXT + '$');
  var lista = [];
  var achados = pasta.getFiles();
  while (achados.hasNext()) {
    var a = achados.next();
    if (a.isTrashed()) continue;
    var m = certo.exec(a.getName());
    if (!m) continue;
    var marca = marcaDe(a);
    lista.push({ obj: a, arquivo: a.getName(), momento: m[1], n: parseInt(m[2], 10), ext: m[3], fala: marca.fala, origem: marca.origem });
  }
  return lista;
}

function salvar(req, props) {
  var slug = slugValido(req.slug);
  var arquivo = String(req.arquivo || '');
  if (arquivo.indexOf(slug + '_') !== 0 || !new RegExp('^[a-z0-9_]+\\.' + AUDIO_EXT + '$').test(arquivo)) {
    throw new Error('Nome de arquivo inválido: ' + arquivo);
  }
  if (!req.audio) throw new Error('Veio sem áudio.');
  var fala = String(req.fala || '');
  if (fala && !/^[a-z0-9]{4,40}$/.test(fala)) throw new Error('Fala inválida.');
  var origem = ORIGENS.indexOf(String(req.origem || '')) >= 0 ? String(req.origem) : 'app';
  var partes = new RegExp('^' + slug + '_(' + MOMENTOS.join('|') + ')_([0-9]+)\\.' + AUDIO_EXT + '$').exec(arquivo);
  var n = partes ? parseInt(partes[2], 10) : null;

  var pasta, f;
  // Trava a pasta do personagem: o dono e o convidado salvando juntos não pegam o mesmo número.
  var trava = LockService.getScriptLock();
  trava.waitLock(30000);
  try {
    pasta = pastaDoPersonagem(props, slug, String(req.personagem || slug).trim());
    var velhos = [];
    if (partes) {
      var momento = partes[1];
      var doMomento = audiosDaPasta(pasta, slug).filter(function (a) { return a.momento === momento; });
      var deOutra = function (a) { return !!(fala && a.fala && a.fala !== fala); };
      if (doMomento.some(function (a) { return a.n === n && deOutra(a); })) {
        // Esse número já é de outra fala (gravaram em dois celulares ao mesmo tempo): esta fica com o próximo livre.
        n = 1 + doMomento.reduce(function (mx, a) { return Math.max(mx, a.n); }, n);
        arquivo = slug + '_' + momento + '_' + n + '.' + partes[3];
      }
      // Regravou a mesma fala: sai o áudio velho dela (o do mesmo número, em qualquer formato, e o de outro
      // número se ela mudou de número).
      velhos = doMomento.filter(function (a) { return !deOutra(a) && (a.n === n || (fala && a.fala === fala)); })
        .map(function (a) { return a.obj; });
    } else {
      var iguais = pasta.getFilesByName(arquivo);
      while (iguais.hasNext()) velhos.push(iguais.next());
    }
    // O áudio velho vai para a lixeira do Drive (dá para recuperar por 30 dias).
    velhos.forEach(function (v) { v.setTrashed(true); });

    var blob = Utilities.newBlob(Utilities.base64Decode(req.audio), String(req.mime || 'audio/webm'), arquivo);
    f = pasta.createFile(blob);
    f.setDescription((fala ? '[fala:' + fala + ':' + origem + '] ' : '') + (req.personagem || slug) + ' - '
      + (req.momento || '') + ': ' + String(req.texto || '').slice(0, 400));
  } finally {
    trava.releaseLock();
  }

  if (req.resumo) escreverResumo(pasta, slug, String(req.resumo));
  return { ok: true, arquivo: f.getName(), n: n, modificado: f.getLastUpdated().getTime(), url: f.getUrl(), pasta: pasta.getUrl() };
}

function pastaRaiz(props) {
  var id = props.getProperty('PASTA_RAIZ_ID');
  if (id) {
    try {
      var p = DriveApp.getFolderById(id);
      if (!p.isTrashed()) return p;
    } catch (x) { /* apagada: cria outra */ }
  }
  var achadas = DriveApp.getRootFolder().getFoldersByName(PASTA_RAIZ_NOME);
  var raiz = achadas.hasNext() ? achadas.next() : DriveApp.getRootFolder().createFolder(PASTA_RAIZ_NOME);
  props.setProperty('PASTA_RAIZ_ID', raiz.getId());
  return raiz;
}

function pastaDoPersonagem(props, slug, nome) {
  var chave = 'PASTA_' + slug;
  var id = props.getProperty(chave);
  if (id) {
    try {
      var p = DriveApp.getFolderById(id);
      if (!p.isTrashed()) return p;
    } catch (x) { /* apagada: cria outra */ }
  }
  var raiz = pastaRaiz(props);
  var achadas = raiz.getFoldersByName(nome);
  var pasta = achadas.hasNext() ? achadas.next() : raiz.createFolder(nome);
  props.setProperty(chave, pasta.getId());
  return pasta;
}

// A pasta do personagem e a subpasta "Fotos" dele (com trava, para dois pedidos juntos não criarem duas).
function pastasDoPersonagem(props, slug, nome) {
  var trava = LockService.getScriptLock();
  trava.waitLock(30000);
  try {
    var pasta = pastaDoPersonagem(props, slug, nome);
    var achadas = pasta.getFoldersByName(PASTA_FOTOS_NOME);
    var fotos = achadas.hasNext() ? achadas.next() : pasta.createFolder(PASTA_FOTOS_NOME);
    return { pasta: pasta, fotos: fotos };
  } finally {
    trava.releaseLock();
  }
}

function escreverResumo(pasta, slug, texto) {
  var nome = slug + '_falas.txt';
  var achados = pasta.getFilesByName(nome);
  if (achados.hasNext()) {
    achados.next().setContent(texto);
  } else {
    pasta.createFile(nome, texto, MimeType.PLAIN_TEXT);
  }
}


// ---------------------------------------------------------------- fotos (frente, esquerda, direita e trás)
//
// Uma foto de 200 MP passa fácil de 30 MB: grande demais para um pedido só ao Apps Script (e o base64
// ainda aumenta um terço). Então a ponte abre no Drive um "envio em partes" (resumable upload) para o
// arquivo, e o celular manda a foto:
//   1. direto para o link dessa sessão (o link só serve para esse arquivo e vale uma semana), ou,
//      se o navegador não deixar,
//   2. em pedaços de 4 MB pela própria ponte (fotoParte).
// No fim, fotoPronta confere o arquivo e põe na lixeira a foto velha do mesmo ângulo.

function nomeDaFoto(req) {
  var slug = String(req.slug || '');
  var angulo = String(req.angulo || '');
  var arquivo = String(req.arquivo || '');
  if (!/^[a-z0-9_]+$/.test(slug)) throw new Error('Nome de arquivo do personagem inválido: ' + slug);
  if (ANGULOS.indexOf(angulo) < 0) throw new Error('Ângulo inválido: ' + angulo);
  if (!new RegExp('^' + slug + '_' + angulo + '\\.(jpg|png|webp|heic|heif|dng)$').test(arquivo)) {
    throw new Error('Nome de arquivo inválido: ' + arquivo);
  }
  return { slug: slug, angulo: angulo, arquivo: arquivo, personagem: String(req.personagem || slug).trim() };
}

function tipoDaFoto(mime) {
  mime = String(mime || '');
  return /^image\/[a-z0-9.+-]+$/i.test(mime) ? mime : 'image/jpeg';
}

function sessaoValida(url) {
  url = String(url || '');
  return url.indexOf(URL_ENVIO_DRIVE + '?') === 0 && /[?&]upload_id=[^&]+/.test(url);
}

function cabecalho(r, nome) {
  var cab = (r.getAllHeaders ? r.getAllHeaders() : r.getHeaders()) || {};
  for (var k in cab) {
    if (String(k).toLowerCase() === nome) return String(Array.isArray(cab[k]) ? cab[k][0] : cab[k]);
  }
  return '';
}

function erroDrive(codigo, corpo) {
  var msg = '';
  try {
    var j = JSON.parse(corpo);
    msg = (j.error && (j.error.message || j.error.status)) || '';
  } catch (x) { msg = String(corpo || '').slice(0, 200); }
  return 'O Drive respondeu ' + codigo + ': ' + String(msg).slice(0, 300);
}

function fotoIniciar(req, props) {
  var n = nomeDaFoto(req);
  var tamanho = parseInt(req.tamanho, 10);
  if (!(tamanho > 0)) throw new Error('A foto veio vazia.');
  if (tamanho > FOTO_MAX_MB * 1024 * 1024) {
    throw new Error('Foto grande demais (' + Math.round(tamanho / 1048576) + ' MB; o máximo é ' + FOTO_MAX_MB + ' MB).');
  }
  var mime = tipoDaFoto(req.mime);
  var pastas = pastasDoPersonagem(props, n.slug, n.personagem);
  var cab = {
    Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
    'X-Upload-Content-Type': mime,
    'X-Upload-Content-Length': String(tamanho)
  };
  // Com a origem do app no pedido, o Drive deixa o celular mandar a foto direto para a sessão (CORS).
  var origem = String(req.origem || '');
  if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origem)) cab.Origin = origem;
  var meta = {
    name: n.arquivo,
    parents: [pastas.fotos.getId()],
    mimeType: mime,
    description: n.personagem + ' - foto de ' + n.angulo + ' (para o modelo 3D)'
  };
  var r;
  try {
    r = abrirSessaoNoDrive(cab, meta);
  } catch (x) {
    if (!cab.Origin) throw x;
    delete cab.Origin; // se o Apps Script recusar o cabeçalho, a foto vai em pedaços pela ponte
    r = abrirSessaoNoDrive(cab, meta);
  }
  var codigo = r.getResponseCode();
  if (codigo !== 200) throw new Error(erroDrive(codigo, r.getContentText()));
  var sessao = cabecalho(r, 'location');
  if (!sessaoValida(sessao)) throw new Error('O Drive não abriu o envio da foto. Tente de novo.');
  return { ok: true, sessao: sessao, pasta: pastas.pasta.getUrl() };
}

function abrirSessaoNoDrive(cab, meta) {
  return UrlFetchApp.fetch(URL_ENVIO_DRIVE + '?uploadType=resumable&supportsAllDrives=true', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    headers: cab,
    payload: JSON.stringify(meta),
    muteHttpExceptions: true
  });
}

// Sem "dados": só pergunta ao Drive quanto da foto já chegou. Com "dados" (base64): manda um pedaço.
function fotoParte(req) {
  var sessao = String(req.sessao || '');
  if (!sessaoValida(sessao)) throw new Error('Envio de foto inválido.');
  var tamanho = parseInt(req.tamanho, 10);
  if (!(tamanho > 0)) throw new Error('Tamanho da foto inválido.');
  var o = {
    method: 'put',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
    followRedirects: false
  };
  if (req.dados) {
    var bytes = Utilities.base64Decode(String(req.dados));
    var inicio = parseInt(req.inicio, 10);
    if (!(inicio >= 0) || !bytes.length || inicio + bytes.length > tamanho) throw new Error('Pedaço da foto fora do lugar.');
    o.headers['Content-Range'] = 'bytes ' + inicio + '-' + (inicio + bytes.length - 1) + '/' + tamanho;
    o.contentType = tipoDaFoto(req.mime);
    o.payload = bytes;
  } else {
    o.headers['Content-Range'] = 'bytes */' + tamanho;
  }
  var r = UrlFetchApp.fetch(sessao, o);
  var codigo = r.getResponseCode();
  if (codigo === 200 || codigo === 201) {
    var j = {};
    try { j = JSON.parse(r.getContentText()); } catch (x) { /* fica sem id */ }
    if (!j.id) throw new Error('O Drive terminou o envio mas não disse qual é o arquivo.');
    return { ok: true, completo: true, recebido: tamanho, id: j.id };
  }
  if (codigo === 308) { // "continue": o Drive diz até que byte já guardou (Range: bytes=0-N)
    var m = /-(\d+)\s*$/.exec(cabecalho(r, 'range'));
    return { ok: true, completo: false, recebido: m ? parseInt(m[1], 10) + 1 : 0 };
  }
  if (codigo === 404 || codigo === 410) return { ok: true, expirou: true };
  throw new Error(erroDrive(codigo, r.getContentText()));
}

function fotoPronta(req, props) {
  var n = nomeDaFoto(req);
  var id = String(req.id || '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Arquivo da foto inválido.');
  var pastas = pastasDoPersonagem(props, n.slug, n.personagem);
  var f = DriveApp.getFileById(id);
  var dentro = false;
  var pais = f.getParents();
  while (pais.hasNext()) if (pais.next().getId() === pastas.fotos.getId()) dentro = true;
  if (!dentro || f.getName() !== n.arquivo) throw new Error('A foto no Drive não é a que o app mandou.');
  // Tirou a foto do mesmo ângulo de novo: a velha vai para a lixeira do Drive (dá para recuperar por 30 dias).
  var iguais = pastas.fotos.getFilesByName(n.arquivo);
  while (iguais.hasNext()) {
    var v = iguais.next();
    if (v.getId() !== id) v.setTrashed(true);
  }
  return { ok: true, arquivo: f.getName(), modificado: f.getLastUpdated().getTime(), url: f.getUrl(), pasta: pastas.pasta.getUrl(), fotos: pastas.fotos.getUrl() };
}


// ---------------------------------------------------------------- apagar do Drive
//
// O app pede para tirar do Drive um áudio ou uma foto. Vai para a LIXEIRA do Drive (dá para recuperar por
// 30 dias; nunca apaga de vez) e só mexe na pasta do personagem (áudio) ou na subpasta Fotos dele (foto),
// pelo nome exato do arquivo. O resumo "<slug>_falas.txt" nunca é apagado.

function apagar(req, props) {
  var tipo = String(req.tipo || '');
  var slug, arquivo, pasta;
  if (tipo === 'foto') {
    var n = nomeDaFoto(req);
    slug = n.slug;
    arquivo = n.arquivo;
    pasta = pastasDoPersonagem(props, slug, n.personagem).fotos;
  } else if (tipo === 'audio') {
    slug = String(req.slug || '');
    arquivo = String(req.arquivo || '');
    if (!/^[a-z0-9_]+$/.test(slug)) throw new Error('Nome de arquivo do personagem inválido: ' + slug);
    var certo = new RegExp('^' + slug + '_(' + MOMENTOS.join('|') + ')_[0-9]+\\.(webm|ogg|m4a|mp4|wav|mp3)$');
    if (!certo.test(arquivo)) throw new Error('Nome de arquivo inválido: ' + arquivo);
    var trava = LockService.getScriptLock();
    trava.waitLock(30000);
    try {
      pasta = pastaDoPersonagem(props, slug, String(req.personagem || slug).trim());
    } finally {
      trava.releaseLock();
    }
  } else {
    throw new Error('Não sei apagar isso: ' + tipo);
  }
  var apagados = 0;
  var achados = pasta.getFilesByName(arquivo);
  while (achados.hasNext()) {
    var f = achados.next();
    if (f.isTrashed()) continue;
    f.setTrashed(true);
    apagados++;
  }
  // Áudio: o resumo da pasta é reescrito sem ele (o app manda o resumo novo).
  if (tipo === 'audio' && req.resumo) escreverResumo(pasta, slug, String(req.resumo));
  return { ok: true, arquivo: arquivo, apagados: apagados };
}


// ---------------------------------------------------------------- baixar no PC
//
// O PC (ferramentas/baixar_do_drive.mjs) pergunta o que há no Drive (listar) e baixa cada arquivo em
// pedaços (baixar). Só sai arquivo de dentro da pasta "Fatal Kombate - Falas": das pastas dos personagens
// e da subpasta Fotos de cada um. O que está na lixeira do Drive não aparece.

function listar(props) {
  var raiz = pastaRaiz(props);
  var personagens = [];
  var pastas = raiz.getFolders();
  while (pastas.hasNext()) {
    var p = pastas.next();
    if (p.isTrashed() || p.getName() === COPIA_PASTA_NOME) continue;
    var item = { nome: p.getName(), id: p.getId(), arquivos: arquivosDaPasta(p, '') };
    var fotos = p.getFoldersByName(PASTA_FOTOS_NOME);
    while (fotos.hasNext()) {
      var f = fotos.next();
      if (!f.isTrashed()) item.arquivos = item.arquivos.concat(arquivosDaPasta(f, PASTA_FOTOS_NOME));
    }
    personagens.push(item);
  }
  return { ok: true, versao: VERSAO, personagens: personagens };
}

function arquivosDaPasta(pasta, sub) {
  var lista = [];
  var achados = pasta.getFiles();
  while (achados.hasNext()) {
    var a = achados.next();
    if (a.isTrashed()) continue;
    lista.push({ nome: a.getName(), id: a.getId(), tamanho: a.getSize(), modificado: a.getLastUpdated().getTime(), sub: sub });
  }
  return lista;
}

// O arquivo está numa pasta de personagem (filha da raiz) ou na subpasta Fotos de uma delas?
function dasFalas(arquivo, raizId) {
  var pais = arquivo.getParents();
  while (pais.hasNext()) {
    var pai = pais.next();
    var avos = pai.getParents();
    while (avos.hasNext()) {
      var avo = avos.next();
      if (avo.getId() === raizId) return true;
      if (pai.getName() !== PASTA_FOTOS_NOME) continue;
      var bisavos = avo.getParents();
      while (bisavos.hasNext()) if (bisavos.next().getId() === raizId) return true;
    }
  }
  return false;
}

function baixar(req, props) {
  var id = String(req.id || '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Arquivo inválido.');
  var f;
  try {
    f = DriveApp.getFileById(id);
  } catch (x) {
    return { ok: true, sumiu: true };
  }
  if (f.isTrashed()) return { ok: true, sumiu: true };
  if (!dasFalas(f, pastaRaiz(props).getId())) throw new Error('Esse arquivo não é das falas.');
  var tamanho = f.getSize();
  var inicio = Math.max(parseInt(req.inicio, 10) || 0, 0);
  if (inicio >= tamanho) return { ok: true, tamanho: tamanho, inicio: inicio, dados: '' };
  var fim = Math.min(inicio + PEDACO_BAIXAR, tamanho) - 1;
  var r = UrlFetchApp.fetch(URL_ARQUIVOS_DRIVE + id + '?alt=media&supportsAllDrives=true', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + inicio + '-' + fim },
    muteHttpExceptions: true
  });
  var codigo = r.getResponseCode();
  if (codigo !== 200 && codigo !== 206) throw new Error(erroDrive(codigo, r.getContentText()));
  var bytes = r.getContent();
  // Se o Drive ignorar o pedido de faixa (Range) e mandar o arquivo inteiro, corta aqui.
  if (codigo === 200 && bytes.length === tamanho) bytes = bytes.slice(inicio, fim + 1);
  if (!bytes.length || bytes.length > fim - inicio + 1) throw new Error('O Drive mandou um pedaço errado do arquivo.');
  return { ok: true, tamanho: tamanho, inicio: inicio, dados: Utilities.base64Encode(bytes) };
}


// ---------------------------------------------------------------- convite (link para a própria pessoa gravar)
//
// O dono cria no app um link de convite para UM personagem: <app>#ponte=<link desta ponte>&convite=<código>.
// Quem abre o link vê só as falas desse personagem (sem mudar o texto e sem apagar), grava o áudio de cada uma
// e manda as 4 fotos. Não vê os outros personagens, não gera falas, não apaga nada do Drive e não sabe a senha.
// O convite fica nas Propriedades do script: CONVITE_<código> (personagem e números) e as falas em pedaços
// CONVITE_<código>_0, _1… (cada Propriedade guarda no máximo 9 KB). Cancelar faz o link parar na hora; criar
// outro para o mesmo personagem cancela o velho.

function codigoValido(codigo) {
  codigo = String(codigo || '');
  return /^[a-f0-9]{32}$/.test(codigo) ? codigo : '';
}

function lerConvite(props, codigo) {
  codigo = codigoValido(codigo);
  if (!codigo) return null;
  var cab = props.getProperty('CONVITE_' + codigo);
  if (!cab) return null;
  var c;
  try { c = JSON.parse(cab); } catch (x) { return null; }
  var texto = '';
  for (var i = 0; i < (c.partes || 0); i++) texto += props.getProperty('CONVITE_' + codigo + '_' + i) || '';
  try {
    c.falas = JSON.parse(texto || '{}');
  } catch (x) {
    c.falas = {};
    c.falasRuins = true; // leu no meio de uma atualização
  }
  c.codigo = codigo;
  c.sessoes = c.sessoes || {};
  return c;
}

function cabecaDoConvite(c, partes) {
  return JSON.stringify({ slug: c.slug, nome: c.nome, contador: c.contador || {}, criado: c.criado,
    atualizado: Date.now(), partes: partes, sessoes: c.sessoes || {} });
}

// Grava o convite. As falas vão só com ASCII (o "é" vira \u00e9): cada pedaço de 8000 letras cabe nos 9 KB.
function gravarConvite(props, c) {
  var texto = JSON.stringify(c.falas || {}).replace(/[\u0080-\uffff]/g, function (ch) {
    return '\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
  });
  var partes = Math.max(1, Math.ceil(texto.length / CONVITE_PEDACO));
  if (partes > 30) throw new Error('Falas demais para o convite: tire algumas.');
  var antes = 0;
  try { antes = JSON.parse(props.getProperty('CONVITE_' + c.codigo) || '{}').partes || 0; } catch (x) { antes = 0; }
  var novas = {};
  for (var i = 0; i < partes; i++) novas['CONVITE_' + c.codigo + '_' + i] = texto.slice(i * CONVITE_PEDACO, (i + 1) * CONVITE_PEDACO);
  novas['CONVITE_' + c.codigo] = cabecaDoConvite(c, partes);
  props.setProperties(novas);
  for (var j = partes; j < antes; j++) props.deleteProperty('CONVITE_' + c.codigo + '_' + j);
}

function apagarConvite(props, codigo) {
  var cab = {};
  try { cab = JSON.parse(props.getProperty('CONVITE_' + codigo) || '{}'); } catch (x) { cab = {}; }
  for (var i = 0; i < (cab.partes || 0); i++) props.deleteProperty('CONVITE_' + codigo + '_' + i);
  props.deleteProperty('CONVITE_' + codigo);
}

function convitesDoPersonagem(props, slug) {
  var achados = [];
  props.getKeys().forEach(function (k) {
    var m = /^CONVITE_([a-f0-9]{32})$/.exec(k);
    if (!m) return;
    try {
      if (JSON.parse(props.getProperty(k)).slug === slug) achados.push(m[1]);
    } catch (x) { /* estragado: fica */ }
  });
  return achados;
}

// As falas que o app do dono manda para o convite: o id e o texto (e o arquivo, se ela já tem áudio).
function falasParaConvite(req) {
  var falas = {};
  MOMENTOS.forEach(function (m) {
    var lista = req.falas && Array.isArray(req.falas[m]) ? req.falas[m] : [];
    var certo = new RegExp('^[a-z0-9_]+_' + m + '_[0-9]+\\.' + AUDIO_EXT + '$');
    falas[m] = [];
    lista.slice(0, 40).forEach(function (f) {
      var id = String((f && f.id) || '');
      var texto = String((f && f.texto) || '').trim().slice(0, 300);
      if (!/^[a-z0-9]{4,40}$/.test(id) || !texto) return;
      var item = { id: id, texto: texto };
      if (certo.test(String((f && f.arquivo) || ''))) item.arquivo = String(f.arquivo);
      falas[m].push(item);
    });
  });
  return falas;
}

function contadorParaConvite(req) {
  var contador = {};
  MOMENTOS.forEach(function (m) {
    var n = parseInt(req.contador && req.contador[m], 10);
    contador[m] = n > 0 && n < 100000 ? n : 0;
  });
  return contador;
}

function conviteCriar(req, props) {
  var slug = slugValido(req.slug);
  var nome = String(req.personagem || slug).trim().slice(0, 80) || slug;
  convitesDoPersonagem(props, slug).forEach(function (cod) { apagarConvite(props, cod); }); // um link por personagem
  var c = {
    codigo: Utilities.getUuid().replace(/-/g, '').toLowerCase(), slug: slug, nome: nome,
    falas: falasParaConvite(req), contador: contadorParaConvite(req), criado: Date.now(), sessoes: {}
  };
  gravarConvite(props, c);
  return { ok: true, convite: c.codigo };
}

// O dono mudou as falas no app: o convite passa a mostrar as novas.
function conviteAtualizar(req, props) {
  var c = lerConvite(props, req.codigo);
  if (!c) return { ok: true, cancelado: true }; // cancelado (ou nunca existiu): o app esquece dele
  if (c.slug !== slugValido(req.slug)) throw new Error('Esse convite é de outro personagem.');
  c.nome = String(req.personagem || c.nome).trim().slice(0, 80) || c.nome;
  c.falas = falasParaConvite(req);
  c.contador = contadorParaConvite(req);
  gravarConvite(props, c);
  return { ok: true };
}

function conviteCancelar(req, props) {
  var codigos = [];
  var codigo = codigoValido(req.codigo);
  if (codigo && props.getProperty('CONVITE_' + codigo)) codigos.push(codigo);
  if (req.slug) {
    convitesDoPersonagem(props, slugValido(req.slug)).forEach(function (cod) {
      if (codigos.indexOf(cod) < 0) codigos.push(cod);
    });
  }
  codigos.forEach(function (cod) { apagarConvite(props, cod); });
  return { ok: true, cancelados: codigos.length };
}

// Quem abre o link de convite: só estas ações, e sempre no personagem do convite.
function comoConvidado(req, props) {
  var c = lerConvite(props, req.convite);
  if (!c) {
    Utilities.sleep(1500);
    return { ok: false, conviteInvalido: true, erro: 'Este link de convite não vale mais. Peça um link novo para quem te mandou.' };
  }
  if (c.falasRuins) throw new Error('O convite estava sendo atualizado. Tente de novo.');
  req.slug = c.slug;
  req.personagem = c.nome;
  switch (req.acao) {
    case 'conviteAbrir':
      return conviteAbrir(c, props);
    case 'salvar':
      var achou = falaDoConvite(c, req.fala);
      if (!achou) throw new Error('Essa fala saiu da lista (quem te convidou tirou): ela não vai para o Drive.');
      if (!new RegExp('^' + c.slug + '_' + achou.momento + '_[0-9]+\\.' + AUDIO_EXT + '$').test(String(req.arquivo || ''))) {
        throw new Error('Nome de arquivo inválido: ' + req.arquivo);
      }
      req.origem = 'convidado';
      req.momento = achou.momento;
      req.texto = achou.fala.texto;
      delete req.resumo; // o resumo das falas é do dono
      return semLinks(salvar(req, props));
    case 'fotoIniciar':
      var r = fotoIniciar(req, props);
      // Anota o envio aberto: pelo convite só se mandam pedaços para os envios do próprio convite.
      c.sessoes[String(req.angulo)] = r.sessao;
      props.setProperty('CONVITE_' + c.codigo, cabecaDoConvite(c, c.partes));
      return semLinks(r);
    case 'fotoParte':
      var doConvite = false;
      for (var a in c.sessoes) if (c.sessoes[a] === String(req.sessao || '')) doConvite = true;
      if (!doConvite) throw new Error('Envio de foto inválido.');
      return fotoParte(req);
    case 'fotoPronta':
      return semLinks(fotoPronta(req, props));
    default:
      return { ok: false, erro: 'Pelo convite só dá para gravar as falas e mandar as fotos.' };
  }
}

// O convidado não tem acesso ao Drive do dono: os links de lá não vão para ele.
function semLinks(r) {
  delete r.url;
  delete r.pasta;
  delete r.fotos;
  return r;
}

function falaDoConvite(c, id) {
  id = String(id || '');
  for (var i = 0; i < MOMENTOS.length; i++) {
    var lista = c.falas[MOMENTOS[i]] || [];
    for (var j = 0; j < lista.length; j++) if (lista[j].id === id) return { momento: MOMENTOS[i], fala: lista[j] };
  }
  return null;
}

// O que o convidado vê: as falas (dizendo quais já têm áudio no Drive), o maior número já usado em cada momento
// (para não repetir) e as fotos que já estão lá.
function conviteAbrir(c, props) {
  var pastas = pastasDoPersonagem(props, c.slug, c.nome);
  var contador = {};
  var porFala = {};
  var porNome = {};
  MOMENTOS.forEach(function (m) { contador[m] = (c.contador && c.contador[m]) || 0; });
  audiosDaPasta(pastas.pasta, c.slug).forEach(function (a) {
    contador[a.momento] = Math.max(contador[a.momento] || 0, a.n);
    if (a.fala) porFala[a.fala] = a;
    porNome[a.arquivo] = a;
  });
  var falas = {};
  MOMENTOS.forEach(function (m) {
    falas[m] = (c.falas[m] || []).map(function (f) {
      // Áudio salvo antes desta versão da ponte (sem a marca da fala): vale o nome que o app do dono mandou.
      var a = porFala[f.id] || (f.arquivo && porNome[f.arquivo] && !porNome[f.arquivo].fala ? porNome[f.arquivo] : null);
      var item = { id: f.id, texto: f.texto };
      if (a) {
        item.n = a.n;
        item.arquivo = a.arquivo;
        item.origem = a.origem || 'app';
        item.modificado = a.obj.getLastUpdated().getTime();
      }
      return item;
    });
  });
  return { ok: true, versao: VERSAO, nome: c.nome, slug: c.slug, falas: falas, contador: contador, fotos: fotosDaPasta(pastas.fotos, c.slug, false) };
}

// A foto mais nova de cada ângulo na pasta Fotos.
function fotosDaPasta(pasta, slug, comLink) {
  var fotos = {};
  var certo = new RegExp('^' + slug + '_(' + ANGULOS.join('|') + ')\\.(jpg|png|webp|heic|heif|dng)$');
  var achados = pasta.getFiles();
  while (achados.hasNext()) {
    var f = achados.next();
    if (f.isTrashed()) continue;
    var m = certo.exec(f.getName());
    if (!m) continue;
    var quando = f.getLastUpdated().getTime();
    if (fotos[m[1]] && fotos[m[1]].modificado >= quando) continue;
    fotos[m[1]] = { arquivo: f.getName(), tamanho: f.getSize(), modificado: quando };
    if (comLink) fotos[m[1]].url = f.getUrl();
  }
  return fotos;
}


// ---------------------------------------------------------------- sincronizar (o app do dono vê o que chegou)
//
// O app do dono pergunta o que está no Drive de um personagem: os áudios (de qual fala e quem fez), as fotos, a
// voz da ElevenLabs e o convite aberto. É assim que aparece no app o que a pessoa gravou pelo convite.

function sincronizar(req, props) {
  var slug = slugValido(req.slug);
  var pastas = pastasDoPersonagem(props, slug, String(req.personagem || slug).trim());
  var audios = audiosDaPasta(pastas.pasta, slug).map(function (a) {
    return { arquivo: a.arquivo, momento: a.momento, n: a.n, fala: a.fala, origem: a.origem, url: a.obj.getUrl(),
      modificado: a.obj.getLastUpdated().getTime() };
  });
  var convites = convitesDoPersonagem(props, slug);
  return { ok: true, audios: audios, fotos: fotosDaPasta(pastas.fotos, slug, true), voz: lerVoz(props, slug),
    convite: convites[0] || '', pasta: pastas.pasta.getUrl() };
}

// Reescreve o resumo <slug>_falas.txt (o app manda depois de receber o que o convidado gravou).
function gravarResumo(req, props) {
  var slug = slugValido(req.slug);
  if (!req.resumo) throw new Error('Veio sem o resumo.');
  var pasta = pastasDoPersonagem(props, slug, String(req.personagem || slug).trim()).pasta;
  escreverResumo(pasta, slug, String(req.resumo));
  return { ok: true };
}


// ---------------------------------------------------------------- voz (ElevenLabs)
//
// Cada personagem pode ter uma voz da ElevenLabs (VOZ_<slug> nas Propriedades): a clonada das gravações da
// própria pessoa (clonagem instantânea, precisa do plano Starter ou maior) ou uma voz escolhida pelo ID. Com ela:
//   - vozFalar: a ElevenLabs fala o texto com a voz dele (gasta crédito por letra);
//   - vozTrocar: você grava com a sua voz e a ElevenLabs troca pela dele (gasta crédito pelo tempo do áudio).
// O áudio volta para o app, que deixa ouvir antes de usar; só o que você escolher vai para o Drive (salvar).

function lerVoz(props, slug) {
  var v = props.getProperty('VOZ_' + slug);
  if (!v) return null;
  try { return JSON.parse(v); } catch (x) { return null; }
}

function vozDoPersonagem(props, slug) {
  var voz = lerVoz(props, slug);
  if (!voz || !voz.id) throw new Error('Este personagem ainda não tem voz da ElevenLabs: clone a voz dele primeiro (em Voz).');
  return voz;
}

function eleven(props, metodo, caminho, o) {
  var chave = props.getProperty('ELEVEN_KEY');
  if (!chave) throw new Error('A ponte está sem ELEVEN_KEY (a chave da ElevenLabs) nas Propriedades do script.');
  o = o || {};
  var opcoes = { method: metodo, headers: { 'xi-api-key': chave }, muteHttpExceptions: true };
  if (o.aceita) opcoes.headers.Accept = o.aceita;
  if (o.json) {
    opcoes.contentType = 'application/json';
    opcoes.payload = JSON.stringify(o.json);
  } else if (o.campos) {
    var corpo = multipart(o.campos);
    opcoes.contentType = corpo.tipo;
    opcoes.payload = corpo.bytes;
  }
  var r = UrlFetchApp.fetch(URL_ELEVEN + caminho, opcoes);
  var codigo = r.getResponseCode();
  if (codigo < 200 || codigo >= 300) {
    var x = new Error(erroEleven(codigo, r.getContentText()));
    x.codigo = codigo;
    throw x;
  }
  return r;
}

function erroEleven(codigo, corpo) {
  var msg = '';
  try {
    var j = JSON.parse(corpo);
    var d = j.detail !== undefined ? j.detail : (j.error || j);
    if (Array.isArray(d)) d = d[0] || {};
    msg = typeof d === 'string' ? d : (d.message || d.msg || d.status || JSON.stringify(d));
  } catch (x) {
    msg = String(corpo || '').slice(0, 200);
  }
  var dica = '';
  if (codigo === 401) dica = ' Confira a ELEVEN_KEY nas Propriedades do script.';
  else if (codigo === 402 || /quota|credit|subscription|plan|tier/i.test(msg)) {
    dica = ' Pode ser falta de créditos ou o plano da ElevenLabs (clonar voz precisa do plano Starter ou maior).';
  } else if (codigo === 429) dica = ' A ElevenLabs está cheia ou passou do limite agora; tente daqui a pouco.';
  return 'A ElevenLabs respondeu ' + codigo + ': ' + String(msg).slice(0, 300) + dica;
}

// Corpo multipart/form-data montado à mão: a clonagem manda vários arquivos no mesmo campo "files", e o
// UrlFetchApp sozinho não repete campo.
function multipart(campos) {
  var fronteira = '----fkfalas' + Utilities.getUuid().replace(/-/g, '');
  var bytes = [];
  var por = function (b) {
    for (var i = 0; i < b.length; i += 4096) Array.prototype.push.apply(bytes, Array.prototype.slice.call(b, i, i + 4096));
  };
  var texto = function (s) { por(Utilities.newBlob(s).getBytes()); };
  campos.forEach(function (c) {
    texto('--' + fronteira + '\r\n');
    if (c.blob) {
      texto('Content-Disposition: form-data; name="' + c.nome + '"; filename="' + c.blob.getName() + '"\r\nContent-Type: '
        + (c.blob.getContentType() || 'application/octet-stream') + '\r\n\r\n');
      por(c.blob.getBytes());
    } else {
      texto('Content-Disposition: form-data; name="' + c.nome + '"\r\n\r\n' + c.valor);
    }
    texto('\r\n');
  });
  texto('--' + fronteira + '--\r\n');
  return { tipo: 'multipart/form-data; boundary=' + fronteira, bytes: bytes };
}

function apagarVozNaEleven(props, id) {
  try {
    eleven(props, 'delete', 'voices/' + id);
    return true;
  } catch (x) {
    return false;
  }
}

// listar: as gravações que podem ir para a clonagem. Sem listar: clona com as escolhidas (arquivos).
function vozClonar(req, props) {
  var slug = slugValido(req.slug);
  var nome = String(req.personagem || slug).trim().slice(0, 60) || slug;
  var pasta = pastasDoPersonagem(props, slug, nome).pasta;
  // Só gravação de gente (do celular do dono ou da própria pessoa pelo convite), nunca o que a IA fez.
  var candidatos = audiosDaPasta(pasta, slug).filter(function (a) { return a.origem !== 'ia' && a.origem !== 'troca'; });
  candidatos.sort(function (a, b) { return MOMENTOS.indexOf(a.momento) - MOMENTOS.indexOf(b.momento) || a.n - b.n; });
  if (req.listar) {
    return {
      ok: true, voz: lerVoz(props, slug), maximo: CLONAR_MAX,
      arquivos: candidatos.map(function (a) {
        return { arquivo: a.arquivo, momento: a.momento, origem: a.origem || 'app', tamanho: a.obj.getSize() };
      })
    };
  }
  if (req.consentimento !== true) throw new Error('Para clonar, confirme que a pessoa concordou em ter a voz clonada.');
  var escolhidos = Array.isArray(req.arquivos)
    ? candidatos.filter(function (a) { return req.arquivos.indexOf(a.arquivo) >= 0; })
    : candidatos.slice(0, CLONAR_MAX);
  if (!escolhidos.length) throw new Error('Não há gravação dele para clonar. Grave algumas falas primeiro (o ideal é 1 a 2 minutos no total).');
  if (escolhidos.length > CLONAR_MAX) throw new Error('No máximo ' + CLONAR_MAX + ' gravações para clonar.');
  var campos = [
    { nome: 'name', valor: 'Fatal Kombate - ' + nome },
    { nome: 'description', valor: 'Voz de ' + nome + ' para o jogo Fatal Kombate, clonada com a autorização dele.' },
    { nome: 'remove_background_noise', valor: req.tirarRuido === false ? 'false' : 'true' }
  ];
  escolhidos.forEach(function (a) { campos.push({ nome: 'files', blob: a.obj.getBlob().setName(a.arquivo) }); });
  var j = JSON.parse(eleven(props, 'post', 'voices/add', { campos: campos }).getContentText());
  if (!j.voice_id) throw new Error('A ElevenLabs não devolveu a voz.');
  var velha = lerVoz(props, slug);
  var voz = { id: j.voice_id, nome: 'Fatal Kombate - ' + nome, clonada: true, quando: Date.now(), gravacoes: escolhidos.length };
  props.setProperty('VOZ_' + slug, JSON.stringify(voz));
  // A voz clonada antes para este personagem sai da ElevenLabs (cada plano tem um limite de vozes).
  if (velha && velha.clonada && velha.id !== voz.id) apagarVozNaEleven(props, velha.id);
  return { ok: true, voz: voz, verificar: !!j.requires_verification };
}

// Usa uma voz que já existe na ElevenLabs (feita lá no site, ou da biblioteca de vozes), pelo ID dela.
function vozDefinir(req, props) {
  var slug = slugValido(req.slug);
  var id = String(req.voz || '').trim();
  if (!/^[A-Za-z0-9]{8,40}$/.test(id)) throw new Error('ID de voz inválido (copie o "Voice ID" da voz na ElevenLabs).');
  var j = JSON.parse(eleven(props, 'get', 'voices/' + id).getContentText());
  var velha = lerVoz(props, slug);
  var voz = { id: id, nome: String(j.name || id).slice(0, 80), clonada: false, quando: Date.now() };
  props.setProperty('VOZ_' + slug, JSON.stringify(voz));
  if (velha && velha.clonada && velha.id !== id) apagarVozNaEleven(props, velha.id);
  return { ok: true, voz: voz };
}

// Tira a voz do personagem (a clonada por este app sai também da ElevenLabs).
function vozApagar(req, props) {
  var slug = slugValido(req.slug);
  var voz = lerVoz(props, slug);
  var saiu = !!(voz && voz.clonada) && apagarVozNaEleven(props, voz.id);
  props.deleteProperty('VOZ_' + slug);
  return { ok: true, apagadaNaEleven: saiu };
}

function vozFalar(req, props) {
  var slug = slugValido(req.slug);
  var voz = vozDoPersonagem(props, slug);
  var texto = String(req.texto || '').trim();
  if (!texto) throw new Error('A fala está vazia.');
  if (texto.length > 600) throw new Error('Fala longa demais para a voz da IA (no máximo 600 letras).');
  var modelo = MODELOS_VOZ.indexOf(req.modelo) >= 0 ? req.modelo : MODELOS_VOZ[0];
  var estabilidade = [0, 0.5, 1].indexOf(Number(req.estabilidade)) >= 0 ? Number(req.estabilidade) : 0.5;
  var pedir = function (m) {
    return eleven(props, 'post', 'text-to-speech/' + voz.id + '?output_format=' + SAIDA_VOZ, {
      aceita: 'audio/mpeg',
      json: { text: texto, model_id: m, voice_settings: { stability: estabilidade, similarity_boost: 0.75 } }
    });
  };
  var r;
  try {
    r = pedir(modelo);
  } catch (x) {
    // Modelo que a conta não tem (ou que saiu): tenta o Multilingual v2, que fala português.
    if (modelo === MODELO_VOZ_RESERVA || [400, 404, 422].indexOf(x.codigo) < 0 || !/model/i.test(x.message)) throw x;
    modelo = MODELO_VOZ_RESERVA;
    r = pedir(modelo);
  }
  return audioDaEleven(r, { modelo: modelo, caracteres: texto.length });
}

function vozTrocar(req, props) {
  var slug = slugValido(req.slug);
  var voz = vozDoPersonagem(props, slug);
  if (!req.audio) throw new Error('Veio sem a sua gravação.');
  var bytes = Utilities.base64Decode(String(req.audio));
  if (bytes.length > 25 * 1024 * 1024) throw new Error('Gravação grande demais para trocar a voz.');
  var mime = String(req.mime || '').split(';')[0].trim().toLowerCase();
  if (!/^audio\/[a-z0-9.+-]+$/.test(mime)) mime = 'audio/wav';
  var campos = function (modelo) {
    return [
      { nome: 'audio', blob: Utilities.newBlob(bytes, mime, 'minha_voz.' + extensao(mime)) },
      { nome: 'model_id', valor: modelo },
      { nome: 'remove_background_noise', valor: req.tirarRuido ? 'true' : 'false' }
    ];
  };
  var modelo = MODELO_TROCA;
  var r;
  try {
    r = eleven(props, 'post', 'voice-changer/' + voz.id + '?output_format=' + SAIDA_VOZ, { aceita: 'audio/mpeg', campos: campos(modelo) });
  } catch (x) {
    // API que ainda só tem o caminho antigo da troca de voz (speech-to-speech).
    if (x.codigo !== 404 && x.codigo !== 405) throw x;
    modelo = 'eleven_multilingual_sts_v2';
    r = eleven(props, 'post', 'speech-to-speech/' + voz.id + '?output_format=' + SAIDA_VOZ, { aceita: 'audio/mpeg', campos: campos(modelo) });
  }
  return audioDaEleven(r, { modelo: modelo });
}

function audioDaEleven(r, extra) {
  var bytes = r.getContent();
  if (!bytes || bytes.length < 100) throw new Error('A ElevenLabs devolveu um áudio vazio.');
  var tipo = cabecalho(r, 'content-type').split(';')[0].trim().toLowerCase();
  var saida = { ok: true, audio: Utilities.base64Encode(bytes), mime: /^audio\/[a-z0-9.+-]+$/.test(tipo) ? tipo : 'audio/mpeg' };
  for (var k in extra) saida[k] = extra[k];
  return saida;
}


// ---------------------------------------------------------------- cópia dos personagens (para outro aparelho)
//
// O app guarda os personagens no navegador; aqui fica uma cópia de cada um (nome, história, falas, o que já está
// no Drive), em "_Cópia do app/<id>.json", para o mesmo app aberto em outro aparelho trazer. COPIA_INDICE diz a
// versão de cada cópia: quem manda diz de qual versão partiu (base). Se outro aparelho mandou antes, a ponte não
// grava e devolve a cópia de lá (conflito), o app junta as duas e manda de novo.

function idDaCopia(id) {
  id = String(id || '');
  if (!/^[a-z0-9]{6,40}$/.test(id)) throw new Error('Personagem inválido para a cópia.');
  return id;
}

function indiceDasCopias(props) {
  try {
    var i = JSON.parse(props.getProperty('COPIA_INDICE') || '{}');
    return i && typeof i === 'object' ? i : {};
  } catch (x) {
    return {};
  }
}

// Cada Propriedade guarda até 9 KB (uns 150 personagens): se encher, saem as marcas de apagado mais velhas.
function gravarIndice(props, indice) {
  var texto = JSON.stringify(indice);
  while (texto.length > 8500) {
    var velho = null;
    for (var id in indice) if (indice[id].apagado && (!velho || indice[id].v < indice[velho].v)) velho = id;
    if (!velho) throw new Error('Personagens demais na cópia do app: apague alguns que não usa mais.');
    delete indice[velho];
    texto = JSON.stringify(indice);
  }
  props.setProperty('COPIA_INDICE', texto);
}

function pastaDaCopia(props) {
  var id = props.getProperty('PASTA_COPIA_ID');
  if (id) {
    try {
      var p = DriveApp.getFolderById(id);
      if (!p.isTrashed()) return p;
    } catch (x) { /* apagada: cria outra */ }
  }
  var raiz = pastaRaiz(props);
  var achadas = raiz.getFoldersByName(COPIA_PASTA_NOME);
  var pasta = achadas.hasNext() ? achadas.next() : raiz.createFolder(COPIA_PASTA_NOME);
  props.setProperty('PASTA_COPIA_ID', pasta.getId());
  return pasta;
}

function arquivoDaCopia(pasta, id) {
  var achados = pasta.getFilesByName(id + '.json');
  while (achados.hasNext()) {
    var a = achados.next();
    if (!a.isTrashed()) return a;
  }
  return null;
}

function lerCopia(props, id) {
  var a = arquivoDaCopia(pastaDaCopia(props), id);
  if (!a) return null;
  try {
    return JSON.parse(a.getBlob().getDataAsString('UTF-8')).dados || null;
  } catch (x) {
    return null;
  }
}

function copiaDoIndice(props, id, e) {
  if (e.apagado) return { id: id, versao: e.v, alterado: e.a || 0, apagado: true };
  var dados = lerCopia(props, id);
  return dados ? { id: id, versao: e.v, alterado: e.a || 0, dados: dados } : null;
}

// O app diz quais versões já tem (conhecidas: {id: versão}); volta o que mudou, e os ids de todas as cópias.
function copiaVer(req, props) {
  var indice = indiceDasCopias(props);
  var conhecidas = req.conhecidas && typeof req.conhecidas === 'object' ? req.conhecidas : {};
  var copias = [];
  var ids = [];
  for (var id in indice) {
    var e = indice[id];
    if (!e.apagado) ids.push(id);
    if (Number(conhecidas[id]) === e.v) continue;
    if (e.apagado && !(id in conhecidas)) continue; // apagado antes de este aparelho conhecer: nada a fazer
    var c = copiaDoIndice(props, id, e);
    if (c) copias.push(c);
    else ids.pop(); // o arquivo sumiu do Drive: o app que tem manda de novo
  }
  return { ok: true, versao: VERSAO, ids: ids, copias: copias };
}

function proximaVersao(e) {
  return Math.max(new Date().getTime(), (e ? e.v : 0) + 1);
}

function copiaSalvar(req, props) {
  var id = idDaCopia(req.id);
  var dados = req.dados;
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('Cópia inválida.');
  var texto = JSON.stringify({ id: id, salvo: new Date().toISOString(), dados: dados });
  if (texto.length > COPIA_MAX) throw new Error('A cópia deste personagem ficou grande demais.');
  var trava = LockService.getScriptLock();
  trava.waitLock(30000);
  try {
    var indice = indiceDasCopias(props);
    var e = indice[id];
    if (e && Number(req.base || 0) !== e.v) {
      var atual = copiaDoIndice(props, id, e);
      if (atual) return { ok: true, conflito: true, atual: atual };
    }
    var pasta = pastaDaCopia(props);
    var a = arquivoDaCopia(pasta, id);
    if (a) a.setContent(texto);
    else pasta.createFile(id + '.json', texto, 'application/json');
    var versao = proximaVersao(e);
    indice[id] = { v: versao, a: Number(req.alterado) || versao };
    gravarIndice(props, indice);
    return { ok: true, versao: versao };
  } finally {
    trava.releaseLock();
  }
}

// Apagado no app: a cópia vai para a lixeira do Drive e o índice lembra, para os outros aparelhos tirarem também.
function copiaApagar(req, props) {
  var id = idDaCopia(req.id);
  var trava = LockService.getScriptLock();
  trava.waitLock(30000);
  try {
    var indice = indiceDasCopias(props);
    var e = indice[id];
    var a = arquivoDaCopia(pastaDaCopia(props), id);
    if (a) a.setTrashed(true);
    var versao = proximaVersao(e);
    indice[id] = { v: versao, a: versao, apagado: true };
    gravarIndice(props, indice);
    return { ok: true, versao: versao };
  } finally {
    trava.releaseLock();
  }
}
