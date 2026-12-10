#!/usr/bin/env bash
# Gera os ícones do app (icones/) com o ffmpeg e a fonte Rockwell Extra Bold do Windows.
# Rodar na pasta app-falas: bash ferramentas/fazer_icones.sh
set -e
FONTE="'C\\:/Windows/Fonts/ROCKEB.TTF'"
desenho() { # $1 = tamanho final, $2 = arquivo
  ffmpeg -loglevel error -y -f lavfi -i "color=c=0x160c06:s=512x512" -frames:v 1 -vf "\
drawbox=x=86:y=146:w=340:h=220:color=0xe8b54a:t=fill,\
drawbox=x=96:y=156:w=320:h=200:color=0xf1e2c0:t=fill,\
drawbox=x=104:y=164:w=304:h=184:color=0x3a1f0c:t=3,\
drawtext=fontfile=$FONTE:text='FK':fontcolor=0x8a1d10:fontsize=130:x=(w-text_w)/2:y=176,\
drawtext=fontfile=$FONTE:text='FALAS':fontcolor=0x3a1f0c:fontsize=44:x=(w-text_w)/2:y=300,\
scale=$1:$1:flags=lanczos" "$2"
}
desenho 512 icones/icone-512.png
desenho 512 icones/icone-mascara-512.png
desenho 192 icones/icone-192.png
echo ok
