import re,glob
S='/tmp/claude-0/s/842747180352/scratchpad/jet/';D='/home/user/my-bits/machline/'
src=''.join(open(f).read() for f in sorted(glob.glob(D+'src/*.js')))
c=open(S+'course.mjs').read();c=c[c.index('courseSrc=`')+11:];c=c[:c.index('`')].strip()
src=src.replace('/*COURSE*/',c)
open(D+'main.js','w').write(src.rstrip()+'\n\n// Packed terrain, jets and ground textures. Credits are in README.md.\nconst MACHLINE_DATA = '+open(S+'data.json').read()+';\n');print(len(open(D+'main.js').read()))
