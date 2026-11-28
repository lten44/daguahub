"""Independent Blender geometry probe; primitives are not approved character assets."""
import bpy, math, json
from mathutils import Vector
from pathlib import Path
import sys
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(args) != 1:
 raise SystemExit('Pass an output directory after --')
root=Path(args[0]).resolve()
root.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
def mat(name,color):
 m=bpy.data.materials.new(name);m.diffuse_color=(*color,1);m.use_nodes=True
 m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(*color,1)
 m.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value=.85
 return m
cream=mat('paw-cream',(0.83,.78,.69));pink=mat('pads-up',(0.75,.33,.39));blue=mat('hero-blue-shirt',(.28,.48,.68));beige=mat('hero-beige-trousers',(.64,.53,.39));skin=mat('body-proxy-only',(.66,.46,.34));hair=mat('black-hair',(.018,.014,.012));dark=mat('frame',(.045,.065,.085));floor=mat('office-bluegrey',(.18,.23,.28));red=mat('chairs',(.34,.025,.035));glass=mat('glass-fragments',(.55,.68,.74));sky=mat('sky',(.55,.66,.76));white=mat('desk',(.52,.57,.59))
def sphere(name,loc,scale,material):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=40,ring_count=24,location=loc)
 o=bpy.context.object;o.name=name;o.scale=scale;o.data.materials.append(material)
 for p in o.data.polygons:p.use_smooth=True
 return o
def box(name,loc,size,material):
 bpy.ops.mesh.primitive_cube_add(size=1,location=loc);o=bpy.context.object;o.name=name;o.scale=size;o.data.materials.append(material);return o
def limb(name,a,b,r,material):
 a,b=Vector(a),Vector(b);o=sphere(name,(a+b)/2,(r,r,(b-a).length/2+r*.3),material);o.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler();return o
glass.node_tree.nodes['Principled BSDF'].inputs['Transmission Weight'].default_value=1.0
glass.node_tree.nodes['Principled BSDF'].inputs['IOR'].default_value=1.45
glass.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value=.08
# Office exists only INSIDE y<0; outside floor is far below, not an office containing a cat.
box('interior-floor',(0,-4,-.1),(18,8,.2),floor)
box('outside-building-sill',(0,.05,-.23),(18,.22,.5),dark)
for x in [-2.3,2.3]:box('window-jamb',(x,0,1.7),(.14,.18,3.4),dark)
box('window-top',(0,0,3.4),(4.7,.18,.14),dark);box('window-bottom',(0,0,.08),(4.7,.20,.16),dark)
box('office-wall-above',(0,0,7.1),(18,.25,7.4),floor)
for x in [-6.65,6.65]:box('office-wall-side',(x,0,1.7),(8.6,.25,3.4),floor)
# No intact glass across the hand: jagged remnants at the upper/lateral edges only.
for i,(x,z) in enumerate([(-2.08,3.19),(-1.72,3.25),(-.85,3.20),(.2,3.28),(1.25,3.20),(2.08,2.85),(-2.14,.58)]):
 mesh=bpy.data.meshes.new('jagged');mesh.from_pydata([(x-.19,0,z+.13),(x+.18,0,z+.12),(x+.035,0,z-.17)],[],[(0,1,2)]);o=bpy.data.objects.new('attached-broken-glass',mesh);bpy.context.collection.objects.link(o);o.data.materials.append(glass)
for i in range(28):
 x=math.sin(i*2.4)*2.1;y=-.2-abs(math.cos(i*1.3))*2.6
 o=box('fallen-glass',(x,y,.015),(.055+(i%3)*.035,.11,.018),glass);o.rotation_euler.z=i*.9
for x in [-3.6,3.6]:
 box('side-desk',(x,-2,.8),(1.7,1.3,.09),white);box('monitor',(x,-1.8,1.15),(.70,.07,.50),dark)
 for y in [-2.45,-3.4]:box('red-chair',(x,y,.56),(.45,.45,.12),red)
# Complete cat anatomy in world space; no photographic billboard.
sphere('outside-torso',(1.8,7.0,-4.2),(3.5,3.0,6.0),cream)
sphere('outside-chest',(1.4,5.0,-.2),(2.5,2.4,3.2),cream)
sphere('outside-head',(1.05,3.6,2.8),(4.0,2.65,3.35),cream)
for x in [-.45,2.55]:
 sphere('white-cheek',(x,1.12,1.9),(1.06,.73,1.05),cream)
 sphere('eye-rim',(x,1.04,3.25),(.57,.22,.57),hair)
 sphere('blue-eye',(x,.85,3.25),(.49,.19,.49),blue)
 sphere('pupil',(x,.68,3.25),(.20,.08,.31),hair)
 sphere('eye-reflection',(x-.13,.61,3.42),(.09,.035,.09),white)
sphere('muzzle-left',(.4,.85,1.95),(.95,.57,.66),cream)
sphere('muzzle-right',(1.7,.85,1.95),(.95,.57,.66),cream)
sphere('cat-pink-nose',(1.05,.16,2.34),(.34,.12,.22),pink)
for x in [-1.6,3.7]:
 sphere('outside-ear',(x,3.2,5.55),(.65,.63,1.05),cream)
 sphere('ear-inner',(x,2.62,5.65),(.37,.09,.58),pink)
for x in [-.1,3.7]:
 limb('outside-standing-leg',(x,7,-5),(x,6,-12.9),.8,cream)
 sphere('outside-ground-foot',(x,5.8,-13.2),(1.0,1.2,.5),cream)
# One connected raised leg: shoulder -> elbow -> wrist -> palm; no floating paw.
path=[(3.0,4.0,-1.1),(2.1,2.0,-.2),(.9,.7,1.34),(.05,-.43,1.36)]
knots=[Vector(p) for p in path];centres=[]
for segment in range(len(knots)-1):
 p0=knots[max(0,segment-1)];p1=knots[segment];p2=knots[segment+1];p3=knots[min(len(knots)-1,segment+2)]
 for j in range(12):
  t=j/12;centres.append(.5*((2*p1)+(-p0+p2)*t+(2*p0-5*p1+4*p2-p3)*t*t+(-p0+3*p1-3*p2+p3)*t*t*t))
centres.append(knots[-1]);vertices=[];faces=[];sides=40
for i,c in enumerate(centres):
 tangent=(centres[min(i+1,len(centres)-1)]-centres[max(0,i-1)]).normalized();u=tangent.cross(Vector((0,0,1))).normalized();v=u.cross(tangent).normalized()
 t=i/(len(centres)-1);rw=.78-.23*t;rh=.44-.18*t
 for j in range(sides):
  a=2*math.pi*j/sides;vertices.append(tuple(c+u*(math.cos(a)*rw)+v*(math.sin(a)*rh)))
for i in range(len(centres)-1):
 for j in range(sides):a=i*sides+j;b=i*sides+(j+1)%sides;faces.append((a,b,b+sides,a+sides))
faces.append(tuple(range(sides-1,-1,-1)));faces.append(tuple((len(centres)-1)*sides+j for j in range(sides)))
mesh=bpy.data.meshes.new('flattened-tapered-wrist');mesh.from_pydata(vertices,[],faces);mesh.update();o=bpy.data.objects.new('one-connected-foreleg',mesh);bpy.context.collection.objects.link(o);o.data.materials.append(cream)
for poly in mesh.polygons:poly.use_smooth=True
sphere('giant-horizontal-paw',(0,-.75,1.36),(1.57,1.05,.34),cream)
sphere('central-pad-UP',(0,-.56,1.685),(.87,.54,.095),pink)
for i,x in enumerate([-1.08,-.39,.39,1.08]):
 y=-1.30-(.14 if i in [1,2] else 0)
 sphere('toe-fur-'+str(i),(x,y,1.41),(.39,.42,.28),cream)
 sphere('toe-pad-UP-'+str(i),(x,y,1.67),(.24,.29,.075),pink)
# Identity comes from the separate selected cat face reference.
# Normal-sized seated proxy: exactly two arms and legs; photographic identity comes from the separate heroine reference.
sphere('hero-hips',(0,-.53,1.91),(.21,.18,.15),beige)
limb('hero-torso',(0,-.53,1.98),(0,-.53,2.38),.19,blue)
box('black-belt',(0,-.53,2.0),(.39,.31,.055),hair)
sphere('neck',(0,-.53,2.43),(.055,.055,.08),skin)
sphere('head-proxy',(0,-.55,2.62),(.115,.11,.15),skin)
sphere('hair-back',(0,-.44,2.63),(.14,.12,.18),hair)
for x in [-.11,.11]:limb('shoulder-length-hair',(x,-.43,2.67),(x,-.43,2.32),.065,hair)
for side in [-1,1]:
 x=side*.12
 limb('thigh',(x,-.56,1.88),(x,-1.22,1.82),.105,beige)
 limb('calf',(x,-1.22,1.82),(x,-1.30,1.31),.075,beige)
 sphere('shoe',(x,-1.39,1.23),(.075,.15,.055),beige)
 limb('upper-arm',(side*.18,-.53,2.31),(side*.30,-.48,2.07),.055,blue)
 limb('forearm',(side*.30,-.48,2.07),(side*.43,-.64,1.81),.046,skin)
 sphere('hand-on-pad',(side*.43,-.65,1.77),(.065,.09,.035),skin)
for o in bpy.context.scene.objects:
 if o.name.startswith(('hero-','black-belt','neck','head-proxy','hair-back','shoulder-length-hair','thigh','calf','shoe','upper-arm','forearm','hand-on-pad')):o.location.y-=.47
for i in range(6):
 x=-13+i*5.5;box('outside-city',(x,21+i*1.6,-10),(2.5,3,18+(i%3)*3),sky)

# Attached, continuous jagged residual glass; the central opening stays empty.
pts=[(-2.23,0,3.31),(-1.92,0,3.12),(-2.10,0,2.91),(-1.84,0,2.72),(-2.08,0,2.42),(-1.94,0,2.20),(-2.14,0,1.96),(-1.90,0,1.69),(-2.11,0,1.35),(-1.98,0,1.10),(-2.18,0,.70),(-2.03,0,.30)]
vertices=[]
for p in pts:vertices.extend([(-2.27,0,p[2]),p])
faces=[(i*2,i*2+1,i*2+3,i*2+2) for i in range(len(pts)-1)]
mesh=bpy.data.meshes.new('residual-pane-strip');mesh.from_pydata(vertices,[],faces);mesh.update();o=bpy.data.objects.new('jagged-attached-glass-strip',mesh);bpy.context.collection.objects.link(o);o.data.materials.append(glass);mod=o.modifiers.new('glass-thickness','SOLIDIFY');mod.thickness=.012
edge=bpy.data.curves.new('broken-glass-edge','CURVE');edge.dimensions='3D';edge.bevel_depth=.008;edge.bevel_resolution=2;sp=edge.splines.new('POLY');sp.points.add(len(pts)-1)
for p,co in zip(sp.points,pts):p.co=(*co,1)
o=bpy.data.objects.new('jagged-open-edge',edge);bpy.context.collection.objects.link(o);o.data.materials.append(white)
box('street-ground',(0,24,-13.75),(70,70,.1),floor)

world=bpy.data.worlds.new('Overcast');world.use_nodes=True;world.node_tree.nodes['Background'].inputs[0].default_value=(.60,.70,.80,1);world.node_tree.nodes['Background'].inputs[1].default_value=.4;bpy.context.scene.world=world
for name,loc,power,size in [('window-softbox',(0,1,6),350,9),('interior-fill',(0,-4,5),180,7)]:
 data=bpy.data.lights.new(name,'AREA');data.energy=power;data.shape='DISK';data.size=size;o=bpy.data.objects.new(name,data);bpy.context.collection.objects.link(o);o.location=loc;o.rotation_euler=(Vector((0,-.5,1.5))-o.location).to_track_quat('-Z','Y').to_euler()
data=bpy.data.cameras.new('Camera');cam=bpy.data.objects.new('Camera',data);bpy.context.collection.objects.link(cam);cam.location=(4.8,-4.8,2.6);target=Vector((-.4,-.6,1.7));cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler();data.type='PERSP';data.lens=28;data.sensor_fit='VERTICAL'
scene=bpy.context.scene;scene.camera=cam;scene.render.engine='CYCLES';scene.cycles.samples=24;scene.cycles.use_denoising=True;scene.render.resolution_x=480;scene.render.resolution_y=864;scene.render.resolution_percentage=100;scene.render.image_settings.file_format='PNG';scene.render.filepath=str(root/'full-body-geometry.png');scene.view_settings.view_transform='Standard';scene.view_settings.look='None'
bpy.ops.wm.save_as_mainfile(filepath=str(root/'full-body-geometry.blend'));bpy.ops.render.render(write_still=True)

cam.location=(16,-18,16);cam.rotation_euler=(Vector((0,3,-3))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.type='ORTHO';cam.data.ortho_scale=28
scene.render.resolution_x=1024;scene.render.resolution_y=1024;scene.render.filepath=str(root/'full-body-world-overview.png');bpy.ops.render.render(write_still=True)
