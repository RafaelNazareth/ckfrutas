import json, sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
f = TTFont('Cinzel.ttf')
f = instantiateVariableFont(f, {'wght': 700})
gs = f.getGlyphSet(); cmap = f.getBestCmap(); hmtx = f['hmtx']
upm = f['head'].unitsPerEm
out = {'upm': upm, 'asc': f['OS/2'].sCapHeight}
def texto(s, track=0):
    pen = SVGPathPen(gs); x = 0
    for ch in s:
        g = cmap[ord(ch)]
        tp = TransformPen(pen, (1,0,0,-1,x,0))
        gs[g].draw(tp)
        x += hmtx[g][0] + track
    return {'d': pen.getCommands(), 'w': x - track}
for k,(s,t) in {'C':('C',0),'K':('K',0),'FRUTAS':('FRUTAS',20),'FRESCAS':('FRESCAS E CONGELADAS',10),'DIST':('DISTRIBUIDORA',180)}.items():
    out[k] = texto(s,t)
json.dump(out, open('glifos.json','w'))
print(upm, out['asc'], {k:v['w'] for k,v in out.items() if isinstance(v,dict)})
