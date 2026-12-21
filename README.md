# Fatal Kombate — Falas

App de celular (site instalável) para montar e gravar as falas dos lutadores novos do **Fatal Kombate**,
o jogo de luta de zoeira entre amigos.

1. Você põe o **nome** do personagem e conta a **história** dele (digitando ou falando no 🎤).
2. A IA (**Grok**, da xAI, ou **Claude**, da Anthropic: você escolhe) sugere falas de boteco para cada momento da luta.
3. Com o amigo do lado, você aperta **● Gravar** em cada fala; ele lê a fala na tela e fala.
4. O áudio vai direto para o seu **Google Drive**, na pasta do personagem, com o nome do momento.
5. Antes das falas, tire as **4 fotos** do amigo (frente, esquerda, direita e trás) para fazer o modelo 3D dele.
6. Amigo longe? Mande um **link de convite**: ele grava as próprias falas e tira as próprias fotos no celular dele,
   sem ver os outros personagens e sem poder mudar o texto.
7. Com a **ElevenLabs**, clone a voz dele: a IA fala as falas com a voz dele (🗣), ou você grava com a sua voz e ela
   troca pela dele (🔁). Você ouve antes e escolhe se usa.
8. Os personagens aparecem em **todo aparelho** em que você abrir o app com a mesma ponte (celular, PC, outro
   celular): o app guarda uma cópia deles no Drive.

| Momento | Quando toca no jogo | Arquivo |
|---|---|---|
| Início | Apresentação, quando ele entra na luta | `<nome>_inicio_<n>` |
| Acerta | Quando acerta um golpe forte (tapão, agarrão, especial) | `<nome>_acerta_<n>` |
| Especial | Quando solta o golpe especial (grito de guerra) | `<nome>_especial_<n>` |
| Apanha | Quando apanha | `<nome>_apanha_<n>` |
| Arremessado | Pego pelo pé e jogado longe | `<nome>_arremessado_<n>` |
| Vitória | Quando ganha a luta | `<nome>_vitoria_<n>` |
| Derrota | Quando perde a luta | `<nome>_derrota_<n>` |

`<nome>` é o nome do personagem sem acento, minúsculo, com `_` no lugar dos espaços ("Nenem Morcego" → `nenem_morcego`).
`<n>` é o número da fala naquele momento (1, 2, 3…): o jogo sorteia entre elas.
O jogo ainda não toca o `_especial` (só o `_acerta` quando o especial acerta): as falas do especial já ficam gravadas para quando tocar.
Personagem que já tinha falas antes de o especial existir mostra **✨ Gerar falas do Especial** nessa parte: gera só o
especial, sem mexer nas outras (precisa da ponte versão 4).

As fotos vão para `<Personagem>/Fotos/` com o nome `<nome>_frente`, `<nome>_esquerda`, `<nome>_direita` e `<nome>_tras`
(`.jpg`, ou `.heic`/`.png`/`.dng` se a câmera salvar assim), do tamanho original.

## Como funciona por dentro

O app é um site estático (GitHub Pages): ele não pode guardar segredo nenhum. Por isso existe a **ponte**,
um script do Google Apps Script que fica **na sua conta Google**:

- guarda as chaves das IAs (nas Propriedades do script, nunca no app nem aqui no GitHub);
- pede as falas para a IA (Grok ou Claude) e transcreve o ditado (Whisper, no Groq: outra empresa, com "q");
- salva os áudios no seu Drive em `Fatal Kombate - Falas/<Personagem>/`, junto com um `<nome>_falas.txt`
  que lista a história e o texto de cada áudio;
- abre no Drive um envio em partes para cada foto. Uma foto de 200 MP passa de 30 MB, grande demais para um pedido só
  ao Apps Script: o celular manda a foto direto para o Drive ou, se o navegador não deixar, em pedaços de 4 MB pela ponte;
- tira do Drive o áudio ou a foto que você apagar no app (🗑): vai para a lixeira do Drive, que guarda por 30 dias;
- guarda os **convites** (um link por personagem): quem abre o link sem a senha só consegue gravar as falas daquele
  personagem e mandar as fotos dele, nada mais;
- fala com a **ElevenLabs** (chave `ELEVEN_KEY`): clona a voz com as gravações que já estão no Drive, fala o texto com
  essa voz e troca uma gravação sua pela voz dele. O áudio volta para o celular, e só vai para o Drive se você escolher.

Cada áudio no Drive leva na descrição de qual fala ele é e quem gravou (`[fala:<id>:app|convidado|ia|troca]`). É assim
que o app do dono sabe o que o convidado gravou, e que dois celulares gravando ao mesmo tempo nunca usam o mesmo número.

- guarda uma **cópia de cada personagem** (nome, história, falas e o que já está no Drive) em
  `Fatal Kombate - Falas/_Cópia do app/`, para o app aberto em outro aparelho trazer. Os áudios e as fotos não vão na
  cópia: já estão nas pastas dos personagens.

O celular só sabe o link da ponte e a senha que você escolher (o do convidado, só o link da ponte e o código do convite).

## 1. Ligar a ponte (uma vez só, no computador)

1. Abra <https://script.google.com> com a sua conta Google e clique em **Novo projeto**.
   Dê o nome **Ponte Fatal Kombate Falas**.
2. Apague o que vier no `Código.gs` e cole todo o conteúdo de [`ponte/Codigo.gs`](ponte/Codigo.gs). Salve (Ctrl+S).
3. Clique na engrenagem (**Configurações do projeto**), desça até **Propriedades do script** e adicione:
   - `SENHA`: uma senha sua (frase comprida e fácil de digitar no celular);
   - `XAI_KEY`: a chave do Grok (<https://console.x.ai>, em API Keys). É paga por uso (compra crédito antes);
   - `ANTHROPIC_KEY`: a chave do Claude (<https://console.anthropic.com/settings/keys>). Também paga por uso;
   - `GROQ_KEY`: a chave do Groq (<https://console.groq.com/keys>), só para o ditado (🎤). Grátis;
   - `ELEVEN_KEY` (opcional): a chave da ElevenLabs (<https://elevenlabs.io/app/settings/api-keys>), para a voz.
     Paga; clonar voz precisa do plano **Starter** ou maior.

   Basta uma das duas IAs para gerar falas; com as duas você compara.
4. Clique em **Implantar → Nova implantação**. No tipo (engrenagem), escolha **App da Web**:
   - Executar como: **Eu**;
   - Quem pode acessar: **Qualquer pessoa** (sem isso o celular não consegue falar com a ponte; a senha protege).
5. Clique em **Implantar** e em **Autorizar acesso**. O Google avisa que o app "não foi verificado" porque é
   seu mesmo: **Avançado → Acessar Ponte Fatal Kombate Falas (não seguro) → Permitir**.
6. Copie o **URL do app da Web** (termina em `/exec`) e mande para você mesmo (WhatsApp, e-mail).

Para trocar o código da ponte depois: cole o novo, salve e vá em **Implantar → Gerenciar implantações → lápis →
Versão: Nova versão → Implantar**. Assim o link continua o mesmo.

Se a foto der erro dizendo que a **Drive API** não está ativada no projeto: no editor do Apps Script, em **Serviços (+)**,
escolha **Drive API** e **Adicionar**, salve e faça a Nova versão de novo.

## 2. Instalar no celular (Android)

1. Abra o app no **Chrome**: <https://andrecorreadossantos.github.io/fatal-kombate-falas/>
2. Toque em **Instalar no celular** (no fim da página) ou no menu ⋮ → **Instalar app** / **Adicionar à tela inicial**.
3. Abra o app, toque em ⚙, cole o link da ponte, digite a senha, **Testar ponte** e **Salvar**.

Atalho: um link no formato `…/fatal-kombate-falas/#ponte=<link da ponte>&senha=<senha>` já deixa tudo configurado
(o que vem depois do `#` não sai do celular).

## 3. Usar

- **Nome e história:** toque no 🎤 ao lado do campo, fale e toque no ■ para terminar. O texto entra no campo
  (o microfone do teclado do celular também funciona). Conte manias, trabalho, bordões, time, bebida, apelidos.
  A **História** fica fechada (mostra só quantas palavras tem): toque nela para abrir.
- **Pedido extra** (opcional): "mais curtas", "fala do cachorro dele", "ele gagueja"…
- Escolha **Grok** ou **Claude** e toque em **Gerar falas**. Cada fala mostra de qual IA veio, para comparar.
- Em cada momento:
  - **↻ Trocar** troca as sugestões que você não gravou nem mexeu;
  - **+ Mais** pede mais sugestões sem tirar as que estão lá;
  - **✎ Minha fala** cria uma fala sua;
  - dá para editar o texto de qualquer fala tocando nele.
- **● Gravar** abre a tela de gravação com a fala em letra grande para o amigo ler. Toque em **PARAR** quando
  ele terminar. O áudio vai sozinho para o Drive (☁ No Drive: …). **▶** ouve de novo, **● Regravar** grava por cima
  (o áudio velho vai para a lixeira do Drive, que guarda por 30 dias), **🗑** apaga o áudio do Drive (vai para a lixeira de
  lá; a fala fica na lista, sem áudio, para gravar de novo), **✕** tira a fala da lista (no Drive ela fica).
- Sem internet ou com internet fraca, o áudio e a foto ficam guardados no celular e o app manda
  sozinho quando der: tenta de novo de tempos em tempos (de 15 s até 5 min), na hora em que a
  internet volta e quando você abre o app. O aviso lá embaixo mostra, por personagem, o que está
  esperando; tocar nele tenta na hora. Com o app fechado nada sobe: abra o app com internet.
- As Fotos e cada momento (Início, Acerta, Especial…) ficam fechados numa sanfona, com quantas falas tem e quantas já foram
  gravadas; toque no nome para abrir.
- Os áudios e as fotos **ficam no celular** mesmo depois de irem para o Drive: dá para ouvir e ver sem internet.
  Cada um diz "☁ No Drive e 📱 no celular" (ou "Só no Drive", se a cópia do celular não existe mais).
- Foto que está **só no Drive** (tirada no outro aparelho ou pelo convite): toque em **📥 Mostrar aqui** e ela vem
  do Drive para este aparelho (aparece no quadro e abre sem internet).
- **+ Novo** cria outro personagem e **🗑 Apagar** (ao lado) tira do app o que está na tela, por exemplo um
  criado por engano. Antes de apagar ele avisa o que ainda não foi para o Drive; o que já está no Drive fica lá.
  Apagado num aparelho, ele sai também dos outros.
- **Vários aparelhos:** abra o app no PC ou em outro celular e ponha a mesma ponte (⚙, link e senha): os
  personagens chegam sozinhos ("Chegou de outro aparelho: …"). O que você muda num aparelho aparece no outro ao
  abrir o app, ao voltar para ele ou em até 1 minuto com ele aberto. Mexeu nos dois ao mesmo tempo? O app junta:
  fala nova, texto mudado e fala tirada de cada lado ficam, e se os dois mudaram a mesma coisa, fica a mudança mais
  nova. Uma gravação nunca se perde: fala gravada num aparelho volta mesmo que o outro tenha tirado ela da lista.
  A gravação que ainda não subiu (sem internet) só aparece no outro aparelho depois que for para o Drive. O aviso lá
  embaixo diz se a cópia está em dia.
- **Fotos** (antes do Início): em cada ângulo, **📷 Câmera** abre a câmera do celular e **🖼 Galeria** escolhe uma foto
  já tirada. Se a câmera que abre não estiver em 200 MP, tire no app Câmera normal e use a Galeria. A foto fica
  **só no celular** até você conferir (toque nela para ver grande) e tocar em **☁ Enviar**; se não ficou boa,
  **🗑 Excluir** (ou tire de novo). Foto que já está no Drive tem **🗑 Apagar do Drive** (vai para a lixeira de lá). O cartão mostra o tamanho (ex.: 16320 × 12240, 200 MP) e o andamento do envio;
  mandar outra por cima troca a foto (a velha vai para a lixeira do Drive). Deixe o app aberto enquanto envia; se fechar ou cair a internet, ele continua de onde parou. Prefira Wi-Fi.
  Para o modelo 3D: corpo inteiro, câmera na altura do peito, mesma distância, fundo liso, boa luz e a mesma pose.
- **Convite** (cartão logo depois das Fotos): **🔗 Criar link de convite** faz um link só deste personagem.
  **📋 Copiar** ou **📤 Mandar** (WhatsApp…) para a própria pessoa. Ela abre no Chrome do celular dela, vê as falas
  em letra grande, grava cada uma (pode regravar) e tira as 4 fotos; tudo vai sozinho para o seu Drive, mesmo com
  internet ruim. Ela **não** muda o texto, não apaga, não gera falas e não vê os outros personagens nem o seu Drive.
  Mudou as falas aqui? O link mostra as novas sozinho. O que ela gravou aparece aqui com a etiqueta **voz dele** (toque
  em **🔄 Ver o que chegou**, ou só abra o app). **✕ Cancelar o link** faz ele parar na hora; criar outro link cancela
  o anterior. Mande só para a própria pessoa: quem tiver o link grava naquele personagem.
- **Voz** (ElevenLabs): **🧬 Clonar a voz dele** mostra as gravações dele que estão no Drive (as da IA ficam de fora);
  escolha as melhores (o ideal é de 1 a 2 minutos no total, só a voz dele), marque que **a pessoa concordou** e clone.
  Também dá para usar uma voz pronta da ElevenLabs pelo **ID**. Com a voz pronta, cada fala ganha:
  - **🗣 Voz da IA**: a ElevenLabs fala o texto com a voz dele;
  - **🔁 Trocar a minha voz**: você grava a fala com a sua voz (com a emoção que quiser) e ela vira a voz dele.

  Nas duas, você ouve antes: **✔ Usar esta** manda para o Drive (etiqueta **voz da IA** ou **voz trocada**), **↻ Outra**
  pede outra (gasta crédito de novo) e **✕ Descartar** joga fora. Se ele mesmo gravar depois, a gravação dele substitui.
  Para todas de uma vez: **🗣 Voz da IA em todas as falas sem áudio**, no cartão Voz, faz e manda uma por uma, sem
  ouvir antes (diz quantas letras vai gastar antes de começar; toque de novo para parar).
- Ajustes (⚙): modelo do Grok, capricho da IA, quantas falas por momento, o modelo e o jeito da voz da IA (solta,
  natural ou firme) e o filtro de ruído do celular (ligado é melhor em bar barulhento; desligado guarda a voz mais crua).

### Custos

- **Grok** (4.7 ou 4.3): pago por uso. Cada "Gerar falas" completo custa menos de um centavo de dólar
  (estimativa; o "Caprichado" gasta mais).
- **Claude** (Opus 5.5): pago por uso. Cada "Gerar falas" completo custa uns poucos centavos de dólar
  (estimativa; o "Caprichado" gasta mais).
- **Groq** (ditado): grátis dentro dos limites da conta (se passar, ele pede para esperar um minuto).
- **ElevenLabs** (voz): paga conforme o plano. A voz da IA gasta créditos por letra da fala; a troca de voz, pelo tempo
  do áudio. Cada **↻ Outra** gasta de novo. Clonar precisa do plano Starter ou maior. Só clone a voz de quem concordou.

## 4. Levar para o jogo

**Sozinho (desde a ponte versão 5):** `ferramentas/baixar_do_drive.mjs` pergunta à ponte o que está no Drive e baixa
o que é novo: cria a pasta de cada personagem com `falas do celular/` e `fotos do celular/`, e põe cada fala no
formato do jogo (como o passo 2 abaixo). O que foi regravado ou apagado no celular vai para `antigas/` (nada é
apagado). O link e a senha da ponte ficam num `ponte.env` só no PC (nunca neste repositório).

```bash
node ferramentas/baixar_do_drive.mjs --destino "<pasta dos personagens>" --pasta "<pasta de controle>" \
  --vozes "<pasta do jogo>/jogo25d/vozes" --perguntar
```

**À mão:**

1. No Drive, baixe a pasta do personagem (`Fatal Kombate - Falas/<Personagem>`, botão direito → Fazer download)
   e descompacte.
2. No computador, na pasta `app-falas`, rode (precisa do ffmpeg):

   ```bash
   bash ferramentas/levar_para_o_jogo.sh "<pasta descompactada>" "<pasta do jogo>/jogo25d/vozes"
   ```

   Cada áudio vira `<nome>_<momento>_<n>.ogg` (Vorbis, mono 48 kHz, sem silêncio nas pontas, −16 LUFS),
   igual às falas que já estão no jogo. Arquivo que já existe não é trocado (use `-f` no fim para trocar).
3. O nome do modelo 3D do lutador no jogo precisa ser o mesmo `<nome>` dos arquivos.

## Para mexer no código

- `index.html`, `estilo.css`, `app.js`: o app. `sw.js` e `manifest.webmanifest`: o que faz ele instalar e abrir sem internet.
- `ponte/Codigo.gs`: a ponte (Apps Script).
- `teste/ponte-local.mjs`: roda a ponte no PC imitando o Apps Script (Drive falso numa pasta), com testes e um
  servidor local do app:

  ```bash
  node teste/ponte-local.mjs --grok-falso --claude-falso --groq-falso --testar   # sem internet
  node teste/ponte-local.mjs --env <.env> --grok-falso --claude-falso --testar    # ditado com o Groq de verdade
  node teste/ponte-local.mjs --env <.env> --grok-falso --claude-falso --servir    # app em http://127.0.0.1:8786
  node teste/ponte-local.mjs --grok-falso --claude-falso --servir --direto-falha  # fotos só em pedaços pela ponte
  node teste/ponte-local.mjs --grok-falso --claude-falso --groq-falso --eleven-falso --testar  # com a ElevenLabs falsa
  ```

  O `--env` lê as chaves de um `.env` (`API_KEY_GROQ`, `XAI_API_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`). Sem o
  `--grok-falso` / `--claude-falso` / `--eleven-falso`, o teste chama o Grok / Claude / ElevenLabs de verdade e **gasta
  crédito**. Para testar o convite no navegador, abra o link do convite em `http://localhost:8786/…` (o dono fica em
  `127.0.0.1`): para o navegador são dois sites, como dois celulares.

- `ferramentas/fazer_icones.sh`: refaz os ícones. Depois de mudar o app, suba a versão em `sw.js` (`CACHE`).
