part of 'animated_hand.dart';

// Joint order in the bundled WebXR generic right-hand mesh. The last joint
// of each chain locates the fingertip and follows the distal phalanx.
const _fingerBones = [
  [1, 2, 3, 4],
  [6, 7, 8, 9],
  [11, 12, 13, 14],
  [16, 17, 18, 19],
  [21, 22, 23, 24],
];

class _HandMesh {
  _HandMesh(this.joints, this.vertices, this.faces);

  final List<_Point3> joints;
  final List<_MeshVertex> vertices;
  final List<_MeshFace> faces;
  late final Rect restBounds = _HandCamera.bounds(vertices);
  late final double wristEnd = vertices.fold<double>(
    0,
    (end, vertex) => math.max(end, vertex.position.y),
  );

  static Future<_HandMesh> load() => rootBundle.loadStructuredBinaryData(
    'assets/hand/right.glb',
    (bytes) async => _decode(bytes),
  );

  static _HandMesh _decode(ByteData bytes) {
    final model = _GlbAsset(bytes);
    final mesh = model.document['meshes'][0]['primitives'][0];
    final attributes = mesh['attributes'];
    final positions = model.accessor(attributes['POSITION'] as int);
    final normals = model.accessor(attributes['NORMAL'] as int);
    final influences = model.accessor(attributes['JOINTS_0'] as int);
    final weights = model.accessor(attributes['WEIGHTS_0'] as int);
    final indices = model.accessor(mesh['indices'] as int);
    final nodes = model.document['nodes'] as List;
    final jointNodes = model.document['skins'][0]['joints'] as List;
    final rest = [
      for (final node in jointNodes)
        _Point3.fromList(nodes[node as int]['translation'] as List),
    ];

    final wrist = rest[0];
    final down = (wrist - rest[11]).unit;
    final spread = rest[21] - rest[6];
    final right = (spread - down * spread.dot(down)).unit;
    final dorsal = down.cross(right);
    _Point3 align(_Point3 value) =>
        _Point3(value.dot(right), value.dot(down), value.dot(dorsal));
    _Point3 fit(_Point3 value) => align(value - wrist) * 1000;

    final joints = rest.map(fit).toList(growable: false);
    final fingerOfBone = List<int?>.filled(joints.length, null);
    for (var finger = 0; finger < _fingerBones.length; finger++) {
      for (final bone in _fingerBones[finger]) {
        fingerOfBone[bone] = finger;
      }
    }
    final vertices = <_MeshVertex>[];
    for (var index = 0; index < positions.count; index++) {
      final position = fit(positions.vector(index));
      final normal = align(normals.vector(index)).unit;
      final jointsForVertex = <_Influence>[];
      final fingerWeights = List<double>.filled(_fingerBones.length, 0);
      for (var influence = 0; influence < 4; influence++) {
        final weight = weights.floatAt(index, influence);
        if (weight <= 0) continue;
        final bone = influences.intAt(index, influence);
        jointsForVertex.add(_Influence(bone, weight));
        final finger = fingerOfBone[bone];
        if (finger != null) fingerWeights[finger] += weight;
      }
      final dominant = fingerWeights.indexWhere((weight) => weight >= 0.5);
      final finger = dominant < 0 ? null : dominant;
      vertices.add(
        _MeshVertex(
          position: position,
          normal: normal,
          influences: jointsForVertex,
          finger: finger,
          nail: finger == null
              ? 0
              : _nailAmount(position, normal, joints, finger),
        ),
      );
    }

    final faces = <_MeshFace>[];
    for (var index = 0; index < indices.count; index += 3) {
      final a = indices.intAt(index, 0);
      final b = indices.intAt(index + 1, 0);
      final c = indices.intAt(index + 2, 0);
      final fingerA = vertices[a].finger;
      final fingerB = vertices[b].finger;
      final fingerC = vertices[c].finger;
      final finger = fingerA == fingerB || fingerA == fingerC
          ? fingerA
          : fingerB == fingerC
          ? fingerB
          : null;
      faces.add(_MeshFace(a, b, c, finger));
    }
    return _HandMesh(joints, vertices, faces);
  }

  static double _nailAmount(
    _Point3 point,
    _Point3 normal,
    List<_Point3> joints,
    int finger,
  ) {
    final chain = _fingerBones[finger];
    final distal = joints[chain[2]];
    final length = joints[chain[3]] - distal;
    final forward = length.unit;
    final sideways = _Point3(-forward.y, forward.x, 0).unit;
    final dorsal = forward.cross(sideways);
    final local = point - distal;
    final along = local.dot(forward) / length.length;
    final halfWidth = const [7.8, 6.1, 6.5, 6.0, 4.8][finger];
    final footprint =
        math.pow((along - 0.60) / 0.53, 4) +
        math.pow(local.dot(sideways) / halfWidth, 4);
    final bed = ((1.13 - footprint) / 0.55).clamp(0.0, 1.0);
    final facing = ((normal.dot(dorsal) - 0.28) / 0.35).clamp(0.0, 1.0);
    return bed * facing;
  }
}

class _MeshVertex {
  const _MeshVertex({
    required this.position,
    required this.normal,
    required this.influences,
    required this.finger,
    required this.nail,
  });

  final _Point3 position;
  final _Point3 normal;
  final List<_Influence> influences;
  final int? finger;
  final double nail;
}

class _Influence {
  const _Influence(this.bone, this.weight);
  final int bone;
  final double weight;
}

class _MeshFace {
  const _MeshFace(this.a, this.b, this.c, this.finger);
  final int a, b, c;
  final int? finger;
}

// The bundled asset uses a single binary buffer. Its accessors describe the
// vertex attributes and indices, so these offsets stay out of the renderer.
class _GlbAsset {
  _GlbAsset(this.bytes) {
    if (bytes.lengthInBytes < 28 ||
        bytes.getUint32(0, Endian.little) != 0x46546c67 ||
        bytes.getUint32(4, Endian.little) != 2) {
      throw const FormatException('Invalid bundled hand mesh');
    }
    final jsonSize = bytes.getUint32(12, Endian.little);
    bufferStart = 20 + jsonSize + 8;
    if (bufferStart > bytes.lengthInBytes) {
      throw const FormatException('Incomplete bundled hand mesh');
    }
    document = jsonDecode(
      utf8.decode(bytes.buffer.asUint8List(bytes.offsetInBytes + 20, jsonSize)),
    ) as Map<String, dynamic>;
  }

  final ByteData bytes;
  late final int bufferStart;
  late final Map<String, dynamic> document;

  _MeshAccessor accessor(int index) {
    final description = document['accessors'][index];
    final bufferView = document['bufferViews'][description['bufferView']];
    final component = description['componentType'] as int;
    final width = switch (component) {
      5121 => 1,
      5123 => 2,
      5126 => 4,
      _ => throw const FormatException('Unsupported hand mesh component'),
    };
    final components = switch (description['type']) {
      'SCALAR' => 1,
      'VEC3' => 3,
      'VEC4' => 4,
      _ => throw const FormatException('Unsupported hand mesh attribute'),
    };
    return _MeshAccessor(
      bytes: bytes,
      offset:
          bufferStart +
          ((bufferView['byteOffset'] as int?) ?? 0) +
          ((description['byteOffset'] as int?) ?? 0),
      count: description['count'] as int,
      stride: (bufferView['byteStride'] as int?) ?? (components * width),
      width: width,
    );
  }
}

class _MeshAccessor {
  const _MeshAccessor({
    required this.bytes,
    required this.offset,
    required this.count,
    required this.stride,
    required this.width,
  });

  final ByteData bytes;
  final int offset, count, stride, width;

  int _at(int index, int component) =>
      offset + index * stride + component * width;

  int intAt(int index, int component) => width == 1
      ? bytes.getUint8(_at(index, component))
      : bytes.getUint16(_at(index, component), Endian.little);

  double floatAt(int index, int component) =>
      bytes.getFloat32(_at(index, component), Endian.little);

  _Point3 vector(int index) =>
      _Point3(floatAt(index, 0), floatAt(index, 1), floatAt(index, 2));
}
