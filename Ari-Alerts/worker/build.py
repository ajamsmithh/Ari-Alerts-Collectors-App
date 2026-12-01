import base64,json
from pathlib import Path
manifest=Path('.openai/hosting.json')
config=json.loads(manifest.read_text())
config.pop('static',None)
manifest.write_text(json.dumps(config,indent=2)+'\n')
output=Path('dist')
types={'.html':'text/html; charset=utf-8','.png':'image/png','.webp':'image/webp','.ttf':'font/ttf','.webmanifest':'application/manifest+json'}
assets={
 '/'+str(path.relative_to(output)):{'type':types[path.suffix],'data':base64.b64encode(path.read_bytes()).decode()}
 for path in sorted(output.rglob('*')) if path.is_file() and path.suffix in types
}
server=output/'server'
server.mkdir(exist_ok=True)
tracker_aliases=next(line for line in (output/'index.html').read_text().splitlines() if line.startswith('const exactPressings='))
(server/'index.js').write_text('const assets='+json.dumps(assets,separators=(',',':'))+';\nconst merchSnapshot='+Path('worker/merch-snapshot.json').read_text()+';\n'+'const remSnapshot='+Path('worker/rem-snapshot.json').read_text()+';\nconst fragranceSnapshot='+Path('worker/fr-snapshot.json').read_text()+';\n'+tracker_aliases+'\n'+Path('worker/index.js').read_text())
