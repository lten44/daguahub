"""Checks proxy scene coordinates only; does not approve generated images."""
import bpy,json
from pathlib import Path
from mathutils import Vector
import sys
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(args) != 1:
 raise SystemExit('Pass an output directory after --')
p=Path(args[0]).resolve()
bpy.ops.wm.open_mainfile(filepath=str(p/'full-body-geometry.blend'))
bpy.context.view_layer.update()
def bounds(o):
 v=[o.matrix_world@Vector(c) for c in o.bound_box]
 return {'min':[min(a[i] for a in v) for i in range(3)],'max':[max(a[i] for a in v) for i in range(3)]}
prefixes=('outside-torso','outside-chest','outside-head','outside-ear','outside-standing-leg','outside-ground-foot','white-cheek','muzzle-','cat-pink-nose','eye-rim','blue-eye','pupil','eye-reflection','ear-inner')
cat={o.name:bounds(o) for o in bpy.context.scene.objects if o.name.startswith(prefixes)}
assert cat, 'No expected cat meshes found'
assert all(b['min'][1]>0 for b in cat.values()),'Cat body crossed office facade'
head=bpy.data.objects['outside-head'];paw=bpy.data.objects['giant-horizontal-paw']
ratio=head.dimensions.x/paw.dimensions.x;assert ratio>=2
arm=bounds(bpy.data.objects['one-connected-foreleg']);assert arm['min'][1]<0<arm['max'][1]
assert arm['min'][2]<1.36<arm['max'][2]
hips=bounds(bpy.data.objects['hero-hips']);pad=bounds(bpy.data.objects['central-pad-UP'])
contact=pad['max'][2]-hips['min'][2];assert -.01<=contact<=.03
pad_normal=bpy.data.objects['central-pad-UP'].matrix_world.to_quaternion()@Vector((0,0,1))
assert pad_normal.z>.99, 'Central pad no longer faces up'
assert len([o for o in bpy.context.scene.objects if o.name.startswith('hand-on-pad')])==2
assert not any(o.name=='selected-cat-head-OUTSIDE' for o in bpy.context.scene.objects)
report={'status':'geometry-proxy-only','coordinateSystem':{'facadeY':0,'inside':'Y<0','outside':'Y>0'},'units':'illustrative metres, not measurements from original','headWidth':head.dimensions.x,'pawWidth':paw.dimensions.x,'ratio':ratio,'catBodyMinimumY':min(b['min'][1] for b in cat.values()),'raisedForelegBounds':arm,'hipsPadOverlapMetres':contact,'padNormal':list(pad_normal),'headIs3DMesh':True,'photoBillboardAbsent':True,'camera':{'position':list(bpy.context.scene.camera.location),'lens':bpy.context.scene.camera.data.lens},'checks':['all selected cat head/body mesh bounds outside','one foreleg mesh bounds cross facade','head/paw world ratio >2','female hip bounds contact with up-facing central pad','two proxy hands','no photo billboard']}
(p/'geometry-validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(report,ensure_ascii=False))
