"""Editable product rig. Replace the geometry and action with the actual subject.
blender -b --factory-startup -P model.py -- edit-XXXX A proof|draft|final
"""
import json
import math
from pathlib import Path
import sys


def ease(x):
    t = min(1, max(0, x))
    return t*t*t*(10+t*(-15+6*t))


def pose(shot, f, variant):
    """Local picture frame, same origin as the score and sound-effect cues."""
    last = max(1, shot["frames"]-1)
    hit = shot["hit"]
    u = f/last
    # A: gradual travel, B: move quickly into the accent then settle.
    b = variant == "B"
    side = -1 if b else 1
    travel = ease(u) if not b else .74*ease(f/max(1, hit))+.26*ease((f-hit)/max(1,last-hit))
    accent = math.exp(-((f-hit)/max(1, last*.075))**2)
    lift = 0
    focus_offset = 0
    move = shot["camera"]
    if move == "macro":
        radius, z, lens = 2.45+1.9*travel, 1.36+.44*travel, 83 if b else 72
        az = side*(-18+30*travel)
        target = (0, -.86, 1.47)
        focus_offset = .36*(1-ease(f/max(1,hit)))
    elif move == "orbit":
        radius, z, lens = 6.9-1.25*travel, 2.45+1.55*travel, 43 if b else 50
        az = side*(-67+111*travel)
        lift = ease(f/max(1,hit))
        target = (0,0,1.65+.54*lift)
    elif move == "crane":
        radius, z, lens = 6.8+1.6*travel, 1.12+4.15*travel, 48 if b else 53
        az = side*(44-48*travel)
        lift = 1-ease(f/max(1,hit))
        target = (0,0,1.65+.29*lift)
    else:
        raise ValueError("Unknown camera; implement this move in pose(): "+str(move))
    a = math.radians(az)
    return dict(location=(radius*math.sin(a),-radius*math.cos(a),z), target=target,
                lens=lens, focus_offset=focus_offset, lift=lift, sweep=side*(travel-.5),
                rim=(1+.65*accent), accent=accent)


def render(edit, variant, quality):
    import bpy
    from mathutils import Vector
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Use a fresh background process; never replace an open project.")
    base = Path(__file__).resolve().parent
    root = Path(edit).resolve()
    if root.parent != base or not root.name.startswith("edit-") or variant not in ("A","B"):
        raise ValueError("Pass the project's edit-* folder and A or B")
    film = json.loads((root/"timeline.json").read_text(encoding="utf-8"))
    if quality not in ("proof","draft","final") or not film.get("cinematic"):
        raise ValueError("Use a cinematic plan and proof, draft or final")
    if film.get("referenceOnly") and quality != "proof":
        raise ValueError("Reference model only. Build the requested subject and re-run plan first.")
    shots = [s for s in film["shots"] if not s.get("clip")]
    if not shots:
        raise ValueError("All shots use clip; no Blender plates needed")
    for shot in shots:
        pose(shot,0,variant)
    out = root/"public"/("proof" if quality=="proof" else "plates")/variant
    if not out.resolve().is_relative_to(root):
        raise ValueError("Output outside edit folder")
    # Separate revisions: never overwrite a previous proof or a finished master.
    out.mkdir(parents=True,exist_ok=False)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64 if quality=="final" else 6
    scene.cycles.use_denoising = True
    scene.render.resolution_x,scene.render.resolution_y = film["width"],film["height"]
    scene.render.resolution_percentage = 100 if quality=="final" else 50
    scene.render.fps = film["fps"]
    scene.render.image_settings.file_format = "PNG"
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.color = (.025,.033,.048)

    def material(name,color,metal=0,rough=.24):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        shader = mat.node_tree.nodes.get("Principled BSDF")
        for label,value in [("Base Color",(*color,1)),("Metallic",metal),("Roughness",rough)]:
            shader.inputs[label].default_value = value
        return mat

    def lathe(name,profile,mat):
        # Radius/height profile with rounded shoulders and moulded edges.
        n = 96
        verts = [(r*math.cos(i*math.tau/n),r*math.sin(i*math.tau/n),z)
                 for r,z in profile for i in range(n)]
        faces = [(j+i,j+(i+1)%n,j+n+(i+1)%n,j+n+i)
                 for j in range(0,len(verts)-n,n) for i in range(n)]
        faces += [tuple(reversed(range(n))),tuple(range(len(verts)-n,len(verts)))]
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts,[],faces)
        mesh.update()
        obj = bpy.data.objects.new(name,mesh)
        scene.collection.objects.link(obj)
        mesh.materials.append(mat)
        for poly in mesh.polygons:
            poly.use_smooth = len(poly.vertices)==4
        edge = obj.modifiers.new("Edge highlights","BEVEL")
        edge.width,edge.segments = .012,3
        return obj

    def aim(obj,target):
        obj.rotation_euler = (Vector(target)-obj.location).to_track_quat("-Z","Y").to_euler()

    jade = material("Jade",(.009,.096,.072),.18,.19)
    brass = material("Brushed brass",(.72,.38,.12),.84)
    stone = material("Slate",(.026,.034,.039),.12,.4)
    lathe("Stage",[(30,-.1),(30,0)],stone)
    lathe("Plinth",[(1.7,0),(1.72,.12),(1.66,.2)],stone)
    lathe("Body",[(.76,.2),(.83,.22),(.86,.31),(.86,2.08),(.84,2.22),
                  (.76,2.34),(.58,2.43),(.42,2.47),(.41,2.65)],jade)
    lathe("Collar",[(.43,2.48),(.45,2.51),(.45,2.62)],brass)
    cap = lathe("Cap",[(.5,0),(.5,.49),(.46,.55)],jade)
    seal = lathe("Seal",[(.29,0),(.3,.025),(.27,.055)],brass)
    seal.location,seal.rotation_euler.x = (0,-.84,1.47),math.pi/2
    # Raised fluting gives the rotation a readable highlight, even without text.
    rib = lathe("Rib",[(.012,0),(.012,.425)],brass)
    for i in range(48):
        part = rib if not i else rib.copy()
        if i:
            scene.collection.objects.link(part)
        part.parent = cap
        a = math.tau*i/48
        part.location = (.5*math.cos(a),.5*math.sin(a),.028)
    lights = []
    for pos,power,size in [((-3,-4,6),620,4),((3,2,5),850,2),((3,-3,2),110,1)]:
        bpy.ops.object.light_add(type="AREA",location=pos)
        lamp = bpy.context.object
        lamp.data.energy,lamp.data.size = power,size
        aim(lamp,(0,0,1.5))
        lights.append(lamp)
    bpy.ops.object.camera_add()
    camera = scene.camera = bpy.context.object
    camera.data.dof.use_dof = True
    for shot in shots:
        frames = range(shot["frames"])
        if quality=="proof":
            frames = sorted({0,shot["hit"],shot["frames"]-1})
        for f in frames:
            absolute = shot["from"]+f
            scene.frame_set(absolute+1)
            p = pose(shot,f,variant)
            camera.location = p["location"]
            aim(camera,p["target"])
            camera.data.lens = p["lens"]
            camera.data.dof.aperture_fstop = 3.2 if shot["camera"]=="macro" else 5.6
            camera.data.dof.focus_distance = (camera.location-Vector(p["target"])).length+p["focus_offset"]
            cap.location.z = 2.63+.65*p["lift"]
            cap.rotation_euler.z = p["lift"]*math.pi*.75
            lights[0].location.x = 8*p["sweep"]
            aim(lights[0],(0,0,1.6))
            lights[1].data.energy = 850*p["rim"]
            scene.render.filepath = str(out/f"{absolute:06d}.png")
            bpy.ops.render.render(write_still=True)
    print("Inspect generated frames:",out)


if __name__=="__main__":
    args = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    if len(args)!=3:
        raise SystemExit("Pass -- edit-XXXX A|B proof|draft|final")
    render(*args)
