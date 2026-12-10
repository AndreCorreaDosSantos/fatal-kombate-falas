/**
 * Ponte do app "Fatal Kombate - Falas".
 *
 * Fica na SUA conta Google (script.google.com) e faz o que um site estático não pode:
 *   - guarda as chaves das IAs (nas Propriedades do script, nunca no app nem no GitHub);
 *   - pede as falas para a IA (Grok, da xAI, ou Claude, da Anthropic);
 *   - transcreve o ditado (Whisper, no Groq: outra empresa, com "q");
 *   - salva os áudios no seu Google Drive, em "Fatal Kombate - Falas/<Personagem>/".
 *
 * Propriedades do script (Configurações do projeto > Propriedades do script):
 *   SENHA          a senha que você digita no app (obrigatória)
 *   XAI_KEY        chave do Grok (xAI) para gerar falas pelo Grok
 *   ANTHROPIC_KEY  chave do Claude para gerar falas pelo Claude
 *   GROQ_KEY       chave do Groq, só para o ditado (🎤 do nome e da história)
 *
 * Implantar: Implantar > Nova implantação > App da Web > Executar como: Eu >
 * Quem pode acessar: Qualquer pessoa. O link termina em /exec.
 * Depois de mudar este código: Implantar > Gerenciar implantações > lápis > Versão: Nova versão
 * (assim o link continua o mesmo).
 */

var VERSAO = 2;
var PASTA_RAIZ_NOME = 'Fatal Kombate - Falas';
var MOMENTOS = ['inicio', 'acerta', 'apanha', 'arremessado', 'vitoria', 'derrota'];
var MODELOS_GROK = ['grok-4.7', 'grok-4.3'];
var MODELO_CLAUDE = 'claude-opus-5-5';
var MODELO_WHISPER = 'whisper-large-v3-turbo';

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

function salvar(req, props) {
  var slug = String(req.slug || '');
  var arquivo = String(req.arquivo || '');
  if (!/^[a-z0-9_]+$/.test(slug)) throw new Error('Nome de arquivo do personagem inválido: ' + slug);
  if (arquivo.indexOf(slug + '_') !== 0 || !/^[a-z0-9_]+\.(webm|ogg|m4a|mp4|wav|mp3)$/.test(arquivo)) {
    throw new Error('Nome de arquivo inválido: ' + arquivo);
  }
  if (!req.audio) throw new Error('Veio sem áudio.');

  var pasta;
  var trava = LockService.getScriptLock();
  trava.waitLock(30000);
  try {
    pasta = pastaDoPersonagem(props, slug, String(req.personagem || slug).trim());
  } finally {
    trava.releaseLock();
  }

  // Regravou a mesma fala: o áudio velho vai para a lixeira do Drive (dá para recuperar por 30 dias).
  var velhos = pasta.getFilesByName(arquivo);
  while (velhos.hasNext()) velhos.next().setTrashed(true);

  var blob = Utilities.newBlob(Utilities.base64Decode(req.audio), String(req.mime || 'audio/webm'), arquivo);
  var f = pasta.createFile(blob);
  f.setDescription((req.personagem || slug) + ' - ' + (req.momento || '') + ': ' + String(req.texto || '').slice(0, 400));

  if (req.resumo) escreverResumo(pasta, slug, String(req.resumo));
  return { ok: true, arquivo: f.getName(), url: f.getUrl(), pasta: pasta.getUrl() };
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

function escreverResumo(pasta, slug, texto) {
  var nome = slug + '_falas.txt';
  var achados = pasta.getFilesByName(nome);
  if (achados.hasNext()) {
    achados.next().setContent(texto);
  } else {
    pasta.createFile(nome, texto, MimeType.PLAIN_TEXT);
  }
}
