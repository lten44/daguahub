"""Render a structural-control candidate from the proxy; no weights or API calls."""
import bpy,json
from pathlib import Path
import sys
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(args) != 1:
 raise SystemExit('Pass an output directory after --')
p=Path(args[0]).resolve()
bpy.ops.wm.open_mainfile(filepath=str(p/'full-body-geometry.blend'))
s=bpy.context.scene
s.render.resolution_x=576;s.render.resolution_y=1024;s.render.resolution_percentage=100
s.view_layers[0].use_pass_z=True
t=bpy.data.node_groups.new('DaguaDepthControl','CompositorNodeTree');s.compositing_node_group=t
t.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
r=t.nodes.new('CompositorNodeRLayers')
dist=t.nodes.new('ShaderNodeMapRange');dist.inputs['From Min'].default_value=3;dist.inputs['From Max'].default_value=20;dist.inputs['To Min'].default_value=1;dist.inputs['To Max'].default_value=0;dist.clamp=True;out=t.nodes.new('NodeGroupOutput');t.links.new(r.outputs['Depth'],dist.inputs['Value']);t.links.new(dist.outputs[0],out.inputs['Image'])
s.view_settings.view_transform='Standard';s.view_settings.look='None';s.view_settings.exposure=0;s.view_settings.gamma=1
s.render.image_settings.file_format='PNG';s.render.image_settings.color_mode='RGB';s.render.image_settings.color_depth='16';s.render.filepath=str(p/'depth-control.png')
bpy.ops.render.render(write_still=True)
assert (p/'depth-control.png').exists()
(p/'control-preparation.json').write_text(json.dumps({'source':'full-body-geometry.blend','kind':'synthetic-3d-geometry','dimensions':[576,1024],'depthSource':'Blender actual Z pass 3..20 illustrative metres mapped 1..0; nearer white','identityNotIncluded':True,'modelNotInstalled':True,'notGeneratedResult':True},indent=2),encoding='utf8')
print('DEPTH_CONTROL_PREPARED_NOT_YET_MODEL_TESTED')
