from pathlib import Path
import numpy as np,json,xml.etree.ElementTree as E
from PIL import Image
import shutil,sys
import argparse, tempfile, zipfile
from pathlib import PurePosixPath

arg=argparse.ArgumentParser(description='Prepare an offline fixture from your own local Inkling archive.')
arg.add_argument('archive',type=Path)
arg.add_argument('--app',required=True,type=Path,help='Path to the inkwave-public directory used for the preview')
arg.add_argument('--out',required=True,type=Path,help='New empty directory outside the source checkout')
arg.add_argument('--slot',choices=('000','001','003','004','006','007'),default='007')
args=arg.parse_args()
roots=[args.app.resolve(),Path(__file__).resolve().parents[3]]
F=args.out.resolve()
if any(F==p or p in F.parents for p in roots):
 arg.error('--out must be outside the source checkout and app directory')
if F.exists() and (not F.is_dir() or any(F.iterdir())):
 arg.error('--out must be a new directory or an empty directory')
A=args.app.resolve()
for n in ('src','vendor','assets'):
 if not (A/n).is_dir():arg.error('missing app directory: '+n)
slot_dir='Har_SQD'+args.slot
slot=slot_dir+'_M'
W=tempfile.TemporaryDirectory(prefix='inkwave-reference-input-')
R=Path(W.name)
F.mkdir(exist_ok=True,parents=True)
for n in ('src','vendor','assets'):
 (F/n).symlink_to(A/n,target_is_directory=True)
for n in ('library','textures'):(R/n).mkdir()
tex=F/'retail-tex';tex.mkdir()
Z={'n':'http://www.collada.org/2005/11/COLLADASchema'}
with zipfile.ZipFile(args.archive) as z:
 def choose(base,name,parent=None):
  entries=[i for i in z.infolist() if not i.is_dir() and PurePosixPath(i.filename).name==name and (parent is None or PurePosixPath(i.filename).parent.name==parent)]
  if len(entries)!=1 or entries[0].file_size>8*1024*1024:
   raise ValueError('archive does not contain a unique bounded '+str((parent,name)))
  data=z.read(entries[0])
  if name.endswith('.dae') and (b'<!DOCTYPE' in data or b'<!ENTITY' in data):raise ValueError('DTD not supported')
  (R/base/name).write_bytes(data)
 choose('library','Player01.dae','Player01')
 choose('library','Eyb_SQD000_M.dae')
 choose('library',slot+'.dae',slot_dir)
 for n in ('m_face_alb.0.png','m_eye_alb.00.png','m_eyelids_alb.1.png',*(f'm_eyelids_opa.{i}.png' for i in range(6))):
  choose('textures',n,'Inkling')
 choose('textures','m_body_alb.png','Inkling')
 for n in ('m_teamcolor_alb.png','m_teamcolor_nrm.png','m_teamcolor_rgh.png'):
  choose('textures',n,slot_dir)
 masks=[i for i in z.infolist() if not i.is_dir() and PurePosixPath(i.filename).parent.name==slot_dir and i.filename.endswith('_2cl.png')]
 if len(masks)!=1 or masks[0].file_size>4*1024*1024:raise ValueError('expected one local hair colour mask')
 (R/'textures'/'m_teamcolor_2cl.png').write_bytes(z.read(masks[0]))
p=R/'textures';face=Image.open(p/'m_face_alb.0.png').convert('RGBA');c=np.asarray(face).copy();v=c[:,:,:3].astype(float)
gray=.2126*v[...,0]+.7152*v[...,1]+.0722*v[...,2]
w=np.clip((gray-55)/62,0.,1.);w=w*w*(3-2*w)
c[:,:,:3]=np.uint8(np.rint(v*w[...,None]+np.array([22,18,27])[None,None,:]*(1-w[...,None])));Image.fromarray(c).save(tex/'face.png')
shutil.copyfile(p/'m_eye_alb.00.png',tex/'eye.png')
px=Image.open(p/'m_eye_alb.00.png').convert('RGB');hv=np.array(px.convert('HSV'));isblue=(hv[:,:,0]>140)&(hv[:,:,0]<195)&(hv[:,:,1]>25);hv[:,:,0][isblue]=128
Image.fromarray(hv,'HSV').convert('RGB').save(tex/'eye-teal.png');shutil.copyfile(p/'m_body_alb.png',tex/'body.png')
for i in range(6):shutil.copyfile(p/f'm_eyelids_opa.{i}.png',tex/f'lid{i}.png')
raw=np.asarray(Image.open(p/'m_teamcolor_alb.png').convert('RGB'),dtype=float)
spot=np.asarray(Image.open(p/'m_teamcolor_2cl.png').convert('L').resize((raw.shape[1],raw.shape[0]),Image.Resampling.BILINEAR),dtype=float)/255.
rough=np.asarray(Image.open(p/'m_teamcolor_rgh.png').convert('L'),dtype=float)/255.
hair_detail=np.clip(.93+.11*(raw.mean(2)-64)/128.-.18*np.maximum(0.,(spot-.29)/.58),0,1)
Image.fromarray(np.repeat(np.rint(hair_detail*255).astype('uint8')[:,:,None],3,axis=2)).save(tex/'hair-detail.png')
Image.fromarray(np.repeat(np.rint((.255+.58*rough)*255).astype('uint8')[:,:,None],3,axis=2)).save(tex/'hair-rough.png')
shutil.copyfile(p/'m_teamcolor_nrm.png', tex/'hair-normal.png')
lidline=np.asarray(Image.open(p/'m_eyelids_alb.1.png').convert('L'),dtype=float)/255.
orig_lidline=lidline.copy()
ye=np.arange(lidline.shape[0]); warped=np.clip(55+(ye-96)*1.55,0,lidline.shape[0]-1).astype(int)
lidline=orig_lidline[warped,:]
lidskin=np.array([204,146,116],float);fold=np.array([58,35,35],float)
Image.fromarray(np.rint(lidskin[None,None,:]*(1-lidline[...,None])+fold[None,None,:]*lidline[...,None]).astype('uint8')).save(tex/'lid-fold.png')
meshes=[]
def parse(base,sel,local_offset=0.):
 root=E.parse(R/'library'/(base+'.dae'))
 for G in root.findall('n:library_geometries/n:geometry',Z):
  name=G.get('name')
  if not sel(name):continue
  mesh=G.find('n:mesh',Z)
  weights=None
  animated=name.startswith(('Mouth','Tooth')) or name=='Body_Model__M_Face'
  if animated:
   for controller in root.findall('n:library_controllers/n:controller/n:skin',Z):
    if controller.get('source')!='#'+G.get('id'):continue
    vw=controller.find('n:vertex_weights',Z)
    ns={}
    for so in controller.findall('n:source',Z):
     for a in so:
      if a.tag.endswith('Name_array'):ns['#'+so.get('id')]=a.text.split()
      if a.tag.endswith('float_array'):ns['#'+so.get('id')]=np.fromstring(a.text,sep=' ')
    inputs={x.get('semantic'):(int(x.get('offset')),ns[x.get('source')]) for x in vw.findall('n:input',Z)}
    counts=np.fromstring(vw.findtext('n:vcount',namespaces=Z),sep=' ',dtype=int)
    raw=np.fromstring(vw.findtext('n:v',namespaces=Z),sep=' ',dtype=int).reshape((-1,2))
    weights=np.zeros((len(counts),2));ni,nn=inputs['JOINT'];wi,ww=inputs['WEIGHT']
    posi=0
    for vi,ct in enumerate(counts):
     for v in raw[posi:posi+ct]:
      n=nn[v[ni]]
      if n in ('joint64','Mouth_Joe'):weights[vi,0]+=ww[v[wi]]
      if n in ('joint62','joint63','Mouth_Corner_L','Mouth_Corner_R'):weights[vi,1]+=ww[v[wi]]
     posi+=ct
    break

  sources={}
  for s in mesh.findall('n:source',Z):
   st=int(s.find('n:technique_common/n:accessor',Z).get('stride'))
   val=np.fromstring(s.findtext('n:float_array',namespaces=Z),sep=' ').reshape(-1,st)
   sources['#'+s.get('id')]=val
  v0=mesh.find("n:vertices/n:input[@semantic='POSITION']",Z).get('source')
  for T in mesh.findall('n:triangles',Z):
   tabs=T.findall('n:input',Z); stride=max(int(q.get('offset','0'))for q in tabs)+1
   data=np.fromstring(T.findtext('n:p',namespaces=Z),sep=' ',dtype=int).reshape(-1,stride)
   def val(inp):return sources[v0 if inp.get('semantic')=='VERTEX' else inp.get('source')][data[:,int(inp.get('offset','0'))]]
   pos=val(next(q for q in tabs if q.get('semantic')=='VERTEX'))
   norm=val(next(q for q in tabs if q.get('semantic')=='NORMAL'))
   uvA=[q for q in tabs if q.get('semantic')=='TEXCOORD'];uv=val(uvA[0] if name.startswith('Har_') else uvA[-1])[:,:2] if uvA else np.zeros((len(pos),2))
   pos=pos[:,[0,2,1]];pos[:,1]+=local_offset;pos[:,2]*=-1;pos=pos*.578375306+[-.000342664,.355897485,.048525922]
   norm=norm[:,[0,2,1]];norm[:,2]*=-1
   mode=('skin' if name.endswith('__M_Face') else 'body' if name=='Body_Model__M_Body' else 'lid' if name.startswith('Eyelids_') else 'eye' if 'Eye_Model' in name else 'brow' if name.startswith('Eyeblow') else 'hairsub' if name.endswith('ColorSub') else 'hair' if name.startswith('Har_') else 'mouth')
   viidx=data[:,int(next(q for q in tabs if q.get('semantic')=='VERTEX').get('offset','0'))]
   jaw=[] if weights is None else weights[viidx].round(6).ravel().tolist()
   meshes.append(dict(jaw=jaw,name=name,mode=mode,positions=pos.round(7).ravel().tolist(),normal=norm.round(6).ravel().tolist(),uv=uv.round(6).ravel().tolist()))
parse('Player01',lambda n:n in ('Body_Model__M_Face','Body_Model__M_Body','Eye_Model__M_Eye','Eyelids_Model__M_Eyelids','Tooth_Model__M_TeamColor') or n.startswith('Mouth'))
parse(slot,lambda n:True,1.2523)
parse('Eyb_SQD000_M',lambda n:True,1.2523)
payload=json.dumps(meshes,separators=(',',':'))
(F/'reference-no-trim.json').write_text(payload)
(F/'retail-head-data.json').write_text(payload)
shutil.copyfile(Path(__file__).with_name('preview.html'),F/'preview.html')
shutil.copyfile(Path(__file__).parent.parent/'character-neck-fit.mjs',F/'character-neck-fit.mjs')
native_slot={'000':0,'001':3,'003':7,'004':2,'006':6,'007':1}[args.slot]
print(f'Local only: http://127.0.0.1:8765/preview.html?hair={native_slot}&neckfit=flare&stockNeck=1&hairMaps=1&teal=1&hs=.954&hy=.0103')

print([(m['name'],m['mode'],len(m['positions'])//9)for m in meshes])
