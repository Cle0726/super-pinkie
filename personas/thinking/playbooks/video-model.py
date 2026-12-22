"""Run in a clean background Blender process: blender -b --factory-startup -P model.py.
Creates a small, editable product turntable with three local proof renders.
"""
import math
from pathlib import Path
import tempfile
import bpy
from mathutils import Vector

if not bpy.app.background or bpy.data.filepath:
    raise RuntimeError("Use a fresh background process; never replace an open project.")
out = Path(tempfile.mkdtemp(prefix="angles-", dir=Path(__file__).resolve().parent))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 8
scene.cycles.use_denoising = True
scene.render.resolution_x = 480
scene.render.resolution_y = 600
scene.render.resolution_percentage = 100
scene.render.fps = 30
scene.frame_end = 90
scene.render.image_settings.file_format = "PNG"
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (0.22, 0.23, 0.23)

def material(name, color, metal=0, rough=0.34):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    for label, value in [("Base Color", (*color, 1)), ("Metallic", metal), ("Roughness", rough)]:
        shader.inputs[label].default_value = value
    return mat

def body(name, radius, depth, center, bevel, mat):
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=radius, depth=depth, location=center)
    model = bpy.context.object
    model.name = name
    model.data.materials.append(mat)
    edge = model.modifiers.new("Edge highlights", "BEVEL")
    edge.width = bevel
    edge.segments = 6
    model.modifiers.new("Studio normals", "WEIGHTED_NORMAL")
    return model

def aim(obj, target):
    obj.rotation_euler = (Vector(target)-obj.location).to_track_quat("-Z","Y").to_euler()

jade = material("Glaze",(0.044,0.25,0.20))
brass = material("Brushed brass",(0.72,0.38,0.12),0.78)
paper = material("Ivory",(0.79,0.70,0.57))
body("Stone",12,.15,(0,0,-.075),.04,paper)
body("Plinth",1.75,.22,(0,0,.11),.045,paper)
body("Bottle",.86,2.25,(0,0,1.345),.20,jade)
body("Collar",.45,.22,(0,0,2.54),.025,brass)
body("Cap",.49,.51,(0,0,2.89),.09,jade)
badge = body("Seal",.29,.04,(0,-.86,1.47),.012,brass)
badge.rotation_euler.x = math.pi/2
for pos,power,size in [((-3,-4,6),620,4),((3,2,5),850,2),((3,-3,2),100,2)]:
    bpy.ops.object.light_add(type="AREA",location=pos)
    lamp = bpy.context.object
    lamp.data.energy, lamp.data.size = power, size
    aim(lamp,(0,0,1.5))
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object
camera.data.lens = 56
camera.data.dof.use_dof = True
camera.data.dof.aperture_fstop = 5.6
for frame,angle,z in [(1,-35,3.8),(45,0,2.6),(90,50,5.6)]:
    rad = math.radians(angle)
    camera.location = (7*math.sin(rad),-7*math.cos(rad),z)
    aim(camera,(0,0,1.48))
    camera.data.dof.focus_distance = camera.location.length - 1.1
    camera.keyframe_insert("location",frame=frame)
    camera.keyframe_insert("rotation_euler",frame=frame)
    camera.data.dof.keyframe_insert("focus_distance",frame=frame)
scene.render.filepath = str(out/"shot-")
bpy.ops.wm.save_as_mainfile(filepath=str(out/"studio.blend"))
for frame in [1,45,90]:
    scene.frame_set(frame)
    scene.render.filepath = str(out/f"angle-{frame}.png")
    bpy.ops.render.render(write_still=True)
print("Review these three angles:", out)
