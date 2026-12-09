import 'dart:math';

import 'rehab_session.dart';
import 'sensor_data.dart';

final _patientIdPattern = RegExp(r'^[A-Za-z0-9_.-]{1,64}$');

bool isPatientIdValid(String value) =>
    value == value.trim() && _patientIdPattern.hasMatch(value);

String recordingTimestamp(DateTime time) => DateTime.fromMillisecondsSinceEpoch(
  time.millisecondsSinceEpoch,
  isUtc: true,
).toIso8601String();

class PatientRecordingRef {
  const PatientRecordingRef({required this.id, required this.patientId});

  factory PatientRecordingRef.create(String patientId) {
    final random = Random.secure();
    final bytes = List.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes
        .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
        .join();
    final id = [
      hex.substring(0, 8),
      hex.substring(8, 12),
      hex.substring(12, 16),
      hex.substring(16, 20),
      hex.substring(20),
    ].join('-');
    return PatientRecordingRef(id: id, patientId: patientId);
  }

  final String id;
  final String patientId;
}

class PatientReading {
  const PatientReading(this.sequence, this.sensor, {required this.calibrated});

  final int sequence;
  final SensorData sensor;
  final bool calibrated;

  Map<String, Object> toJson() => {
    'sequence': sequence,
    'capturedAt': recordingTimestamp(sensor.timestamp),
    'fingers': [
      sensor.thumb,
      sensor.index,
      sensor.middle,
      sensor.ring,
      sensor.pinky,
    ],
    'grip': sensor.grip,
    'calibrated': calibrated,
  };
}

class PatientRecordingSummary {
  const PatientRecordingSummary({
    required this.id,
    required this.startedAt,
    required this.endedAt,
    required this.readingCount,
  });

  factory PatientRecordingSummary.fromJson(Map<String, dynamic> row) =>
      PatientRecordingSummary(
        id: row['id'] as String,
        startedAt: DateTime.parse(row['startedAt'] as String),
        endedAt: switch (row['endedAt']) {
          final String time => DateTime.parse(time),
          _ => null,
        },
        readingCount: row['readingCount'] as int,
      );

  final String id;
  final DateTime startedAt;
  final DateTime? endedAt;
  final int readingCount;
}

class RecordingAnalysis {
  const RecordingAnalysis({
    required this.summary,
    required this.duration,
    required this.calibratedReadingCount,
    required this.maxGrip,
    required this.averageGrip,
    required this.averageMovement,
    required this.fingerAverages,
  });

  factory RecordingAnalysis.fromJson(Map<String, dynamic> row) =>
      RecordingAnalysis(
        summary: PatientRecordingSummary.fromJson(row),
        duration: Duration(milliseconds: row['durationMs'] as int),
        calibratedReadingCount: row['calibratedReadingCount'] as int,
        maxGrip: row['maxGrip'] as int?,
        averageGrip: (row['averageGrip'] as num?)?.toDouble(),
        averageMovement: (row['averageMovement'] as num?)?.toDouble(),
        fingerAverages: (row['fingerAverages'] as List<dynamic>?)
            ?.map((value) => (value as num).toDouble())
            .toList(growable: false),
      );

  final PatientRecordingSummary summary;
  final Duration duration;
  final int calibratedReadingCount;
  final int? maxGrip;
  final double? averageGrip;
  final double? averageMovement;
  final List<double>? fingerAverages;
}

class PatientAnalysis {
  const PatientAnalysis({
    required this.current,
    required this.previous,
    required this.exercises,
  });

  factory PatientAnalysis.fromJson(Map<String, dynamic> row) => PatientAnalysis(
    current: RecordingAnalysis.fromJson(row['current'] as Map<String, dynamic>),
    previous: switch (row['previous']) {
      final Map<String, dynamic> previous => RecordingAnalysis.fromJson(
        previous,
      ),
      _ => null,
    },
    exercises: (row['exercises'] as List<dynamic>)
        .map(
          (exercise) => RehabSession.fromMap(exercise as Map<String, dynamic>),
        )
        .toList(growable: false),
  );

  final RecordingAnalysis current;
  final RecordingAnalysis? previous;
  final List<RehabSession> exercises;
}
