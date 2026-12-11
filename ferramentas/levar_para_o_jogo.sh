#!/usr/bin/env bash
# Leva as falas gravadas pelo app (baixadas da pasta do personagem no Drive) para o formato do jogo.
#
#   bash ferramentas/levar_para_o_jogo.sh <pasta com os áudios baixados> <pasta de saída> [-f]
#
# Cada <nome>_<momento>_<n>.webm/.ogg/.m4a vira <nome>_<momento>_<n>.ogg (Vorbis, que o Godot abre),
# com o mesmo tratamento das falas do Willian: mono 48 kHz, tira o silêncio do começo e do fim,
# fade curto nas pontas e volume de -16 LUFS. O que a pessoa fala não muda.
# A pasta de saída pode ser a jogo25d/vozes. Não troca arquivo que já existe, a não ser com -f.
# Não cria nem apaga arquivo temporário.
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "uso: bash ferramentas/levar_para_o_jogo.sh <pasta com os áudios> <pasta de saída> [-f]"
  exit 1
fi
ENTRADA="$1"
SAIDA="$2"
TROCAR="${3:-}"
[ -d "$ENTRADA" ] || { echo "Não achei a pasta $ENTRADA"; exit 1; }
[ -d "$SAIDA" ] || { echo "Não achei a pasta $SAIDA"; exit 1; }

CORTE="silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.04,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,afade=t=in:d=0.03,areverse,afade=t=in:d=0.01"
MOMENTOS="inicio|acerta|especial|apanha|arremessado|vitoria|derrota"
feitos=0
for ARQ in "$ENTRADA"/*; do
  [ -f "$ARQ" ] || continue
  BASE=$(basename "$ARQ")
  case "$BASE" in *_falas.txt) continue ;; esac
  if ! [[ "$BASE" =~ ^([a-z0-9_]+_($MOMENTOS)(_[0-9]+)?)\.(webm|ogg|m4a|mp4|wav|mp3)$ ]]; then
    echo "pulei (nome fora do padrão): $BASE"
    continue
  fi
  NOME="${BASH_REMATCH[1]}"
  DESTINO="$SAIDA/$NOME.ogg"
  if [ -e "$DESTINO" ] && [ "$TROCAR" != "-f" ]; then
    echo "pulei (já existe, use -f para trocar): $DESTINO"
    continue
  fi
  I=$(ffmpeg -nostdin -hide_banner -i "$ARQ" -ac 1 -ar 48000 -af "$CORTE,ebur128" -f null - 2>&1 | grep -E "^\s+I:" | tail -1 | awk '{print $2}')
  if [ -z "$I" ] || [ "$I" = "-inf" ] || [ "$I" = "-70.0" ]; then
    echo "pulei (sem som): $BASE"
    continue
  fi
  G=$(awk "BEGIN{printf \"%.2f\", -16-($I)}")
  ffmpeg -nostdin -y -v error -i "$ARQ" -ac 1 -ar 48000 \
    -af "$CORTE,volume=${G}dB,alimiter=limit=0.89:attack=2:release=50:level=disabled" \
    -c:a libvorbis -q:a 6 "$DESTINO"
  D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$DESTINO")
  echo "$NOME.ogg: $I LUFS antes, ganho $G dB, $D s"
  feitos=$((feitos + 1))
done
echo "$feitos fala(s) prontas em $SAIDA"
