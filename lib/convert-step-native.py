"""
超大 STEP 服务器端原生转换（OCP 7.7.2 / pythonocc-core）
由 web-admin lib/convert-step.cjs 在输入 STEP 总大小超过阈值时调用。
用法: python convert-step-native.py <outdir> <step1> [step2 ...]
输出: <outdir>/parts.json, <outdir>/parts.bin（字节偏移正确）

2026-12-18: 除实体（TopAbs_SOLID）外，补充输出「不在实体里的壳/自由面」
（部分 STEP 里的外部模型/机器人以曲面形式存在，之前会被漏掉）。
2026-12-20 复核整改（R04/R10/R11）：
  - 读取器按“文件内容”选择（IGES 特征 → IGESControl_Reader），不再只看扩展名（部分 .step 实为 IGES）；
  - 逐件模式（PBOOK_NATIVE_PER_PART=1）同时三角化“自由面”（表面型 IGES/STEP 之前 0 网格必败）；
  - 逐件后仍为 0 网格时回退整形体三角化。
"""
import sys, os, json, time, re
from array import array

from OCP.STEPControl import STEPControl_Reader
from OCP.IFSelect import IFSelect_RetDone
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_SOLID, TopAbs_FACE, TopAbs_SHELL
from OCP.TopoDS import TopoDS
from OCP.BRep import BRep_Tool
from OCP.TopLoc import TopLoc_Location

PALETTE = [
    (0.80, 0.12, 0.12), (0.12, 0.30, 0.80), (0.92, 0.62, 0.10), (0.15, 0.65, 0.35),
    (0.55, 0.25, 0.65), (0.20, 0.65, 0.70), (0.90, 0.45, 0.15), (0.45, 0.52, 0.60),
]


def mesh_from_faces(faces_getter):
    """faces_getter: 返回 TopoDS_Face 迭代器；输出 (pos, idx, base)"""
    pos = array('f'); idx = array('I'); base = 0
    for face in faces_getter:
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            trsf = loc.Transformation()
            identity = loc.IsIdentity()
            nb = tri.NbNodes()
            for i in range(1, nb + 1):
                p = tri.Node(i)
                if not identity:
                    p = p.Transformed(trsf)
                pos.extend((p.X(), p.Y(), p.Z()))
            nt = tri.NbTriangles()
            for i in range(1, nt + 1):
                a, b, c = tri.Triangle(i).Get()
                idx.extend((base + a - 1, base + b - 1, base + c - 1))
            base += nb
    return pos, idx


def faces_in_shape(sh):
    exp = TopExp_Explorer(sh, TopAbs_FACE)
    while exp.More():
        yield TopoDS.Face_s(exp.Current())
        exp.Next()


def detect_kind(path):
    """按内容识别 STEP / IGES（扩展名可能是错的：部分 .step 实为 IGES）。"""
    low = str(path).lower()
    head = b''
    try:
        with open(path, 'rb') as f:
            head = f.read(4096)
    except Exception:
        head = b''
    txt = head.decode('latin1', 'ignore')
    if 'ISO-10303-21' in txt[:1024]:
        return 'step'
    if 'IGES' in txt or re.search(r'(?m)^.{72}[SGDPT]\s*\d+', txt):
        return 'iges'
    if low.endswith('.igs') or low.endswith('.iges'):
        return 'iges'
    return 'step'


def main():
    outdir = sys.argv[1]
    files = [f for f in sys.argv[2:] if f]
    os.makedirs(outdir, exist_ok=True)
    t0 = time.time()

    def log(*a):
        print(f'[{time.time()-t0:7.1f}s]', *a, flush=True)

    meshes = []
    for step in files:
        log('read', step, os.path.getsize(step))
        kind = detect_kind(step)
        log('kind', kind)
        if kind == 'iges':
            from OCP.IGESControl import IGESControl_Reader
            reader = IGESControl_Reader()
        else:
            reader = STEPControl_Reader()
        st = reader.ReadFile(step)
        if st != IFSelect_RetDone:
            raise SystemExit(f'几何文件读取失败：{step} status={st}')
        reader.TransferRoots()
        shape = reader.OneShape()
        if shape.IsNull():
            raise SystemExit(f'OneShape 为空：{step}')
        log('transfer ok; mesh')
        base_name = os.path.splitext(os.path.basename(step))[0]
        solids = []
        exp = TopExp_Explorer(shape, TopAbs_SOLID)
        while exp.More():
            solids.append(TopoDS.Solid_s(exp.Current()))
            exp.Next()
        free_shells = []
        exp2 = TopExp_Explorer(shape, TopAbs_SHELL, TopAbs_SOLID)
        while exp2.More():
            free_shells.append(TopoDS.Shell_s(exp2.Current()))
            exp2.Next()
        per_part = os.environ.get('PBOOK_NATIVE_PER_PART', '1') != '0'
        free_faces = []
        expf = TopExp_Explorer(shape, TopAbs_FACE, TopAbs_SHELL)
        while expf.More():
            free_faces.append(TopoDS.Face_s(expf.Current()))
            expf.Next()

        def mesh_whole():
            BRepMesh_IncrementalMesh(shape, 2.5, True, 1.0, True).Perform()

        def mesh_parts():
            # 逐 part 三角化：有些整机并行三角化会内存爆炸（如 B2-0434），逐件做则正常；
            # 同时逐面三角化“自由面”，否则表面型 IGES/STEP（无 solid/shell）会 0 网格。
            for sd in solids:
                BRepMesh_IncrementalMesh(sd, 2.5, True, 1.0, True).Perform()
            for sh2 in free_shells:
                BRepMesh_IncrementalMesh(sh2, 2.5, True, 1.0, True).Perform()
            for fc in free_faces:
                BRepMesh_IncrementalMesh(fc, 2.5, True, 1.0, True).Perform()

        def collect_all():
            before_n = len(meshes)
            for si, solid in enumerate(solids, 1):
                pos, idx = mesh_from_faces(faces_in_shape(solid))
                if pos:
                    meshes.append({
                        'name': f'{base_name}_零件_{si}',
                        'color': PALETTE[(len(meshes)) % len(PALETTE)],
                        'position': pos,
                        'index': idx,
                    })
                if si % 200 == 0:
                    log('solids', si, 'meshes', len(meshes))
            log('done solids', step, 'solids', len(solids))
            log('free shells', len(free_shells))
            for qi, shell in enumerate(free_shells, 1):
                pos, idx = mesh_from_faces(faces_in_shape(shell))
                if pos:
                    meshes.append({
                        'name': f'{base_name}_曲面_{qi}',
                        'color': PALETTE[(len(meshes)) % len(PALETTE)],
                        'position': pos,
                        'index': idx,
                    })
            # 直接挂在根下、不属于壳的自由面（表面型 IGES 常见）
            free_face_count = 0
            pos = array('f'); idx = array('I'); base = 0
            for face in free_faces:
                loc = TopLoc_Location()
                tri = BRep_Tool.Triangulation_s(face, loc)
                if tri is not None:
                    free_face_count += 1
                    trsf = loc.Transformation(); identity = loc.IsIdentity()
                    nb = tri.NbNodes()
                    for i in range(1, nb + 1):
                        p = tri.Node(i)
                        if not identity:
                            p = p.Transformed(trsf)
                        pos.extend((p.X(), p.Y(), p.Z()))
                    nt = tri.NbTriangles()
                    for i in range(1, nt + 1):
                        a, b, c = tri.Triangle(i).Get()
                        idx.extend((base + a - 1, base + b - 1, base + c - 1))
                    base += nb
            if pos:
                meshes.append({
                    'name': f'{base_name}_曲面_0',
                    'color': PALETTE[(len(meshes)) % len(PALETTE)],
                    'position': pos,
                    'index': idx,
                })
            log('free faces', free_face_count)
            return len(meshes) - before_n

        if per_part:
            if not solids and not free_shells:
                # 纯表面模型（IGES/STEP 只有自由面）：整体三角化更快、接缝更少（R04 实测 B2-2966 13.9s vs 逐面 139s）
                mesh_whole()
                added = collect_all()
                log('mesh done (whole, surface-only)', 'freeFaces', len(free_faces), 'added', added)
            else:
                mesh_parts()
                added = collect_all()
                log('mesh done (per-part)', len(solids), 'solids', len(free_shells), 'shells', len(free_faces), 'freeFaces', 'added', added)
                if added == 0:
                    log('per-part produced 0 meshes; fallback to whole-shape mesh')
                    mesh_whole()
                    again = collect_all()
                    log('whole-shape fallback added', again)
        else:
            mesh_whole()
            added = collect_all()
            log('mesh done (whole)', 'added', added)

    bin_path = os.path.join(outdir, 'parts.bin')
    parts = []
    total_verts = total_tris = 0
    with open(bin_path, 'wb') as f:
        pos_off = 0
        for m in meshes:
            pos_bytes = m['position'].tobytes()
            idx_bytes = m['index'].tobytes()
            f.write(pos_bytes)
            idx_off = pos_off + len(pos_bytes)
            f.write(idx_bytes)
            parts.append({
                'name': m['name'],
                'color': m['color'],
                'vertexCount': len(m['position']) // 3,
                'indexCount': len(m['index']),
                'positionOffset': pos_off,
                'indexOffset': idx_off,
            })
            pos_off = idx_off + len(idx_bytes)
            total_verts += len(m['position']) // 3
            total_tris += len(m['index']) // 3
    meta = {
        'parts': parts,
        'totalVerts': int(total_verts),
        'totalTris': int(total_tris),
        'deflection': 2.5,
        'angular': 1.0,
        'bin': 'parts.bin',
        'sources': files,
    }
    with open(os.path.join(outdir, 'parts.json'), 'w', encoding='utf8') as f:
        json.dump(meta, f, ensure_ascii=False)
    log('ALL DONE parts=', len(parts), 'verts=', total_verts, 'tris=', total_tris, 'binMB=', round(os.path.getsize(bin_path) / 1048576, 1))
    print('NATIVE_OK', len(parts), total_verts, total_tris, os.path.getsize(bin_path), flush=True)


if __name__ == '__main__':
    main()
