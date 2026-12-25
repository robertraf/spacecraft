from pathlib import Path
from PIL import Image
import numpy as np
root=Path('public/assets')
files=list((root/'textures').glob('*.webp'))
assert len(files)==16
total=sum(p.stat().st_size for p in files+list((root/'models').glob('*.glb.gz')))
assert total<=14000000
print('Total',total)
for p in sorted(files):
 a=np.asarray(Image.open(p),float)
 ground=p.name.startswith('ground')
 h,w,limit=(1024,1024,400000) if ground else (2048,4096,1500000) if p.stem=='space' else (512,1024,150000) if p.name.startswith('sky') else (1024,2048,500000)
 assert a.shape==(h,w,3) and p.stat().st_size<=limit
 ratios=[]
 for axis in ([1,0] if ground else [1]):
  b=np.moveaxis(a,axis,0)
  edge=np.abs(b[0]-b[-1]).mean()
  step=np.abs(np.diff(b,axis=0)).mean()
  ratios.append(round(float(edge/step),2))
 print(p.name,p.stat().st_size,ratios)
 assert max(ratios)<1.55
