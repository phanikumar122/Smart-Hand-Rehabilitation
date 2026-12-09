import 'dart:async';
import 'dart:collection';

import 'package:flutter/foundation.dart';

import '../models/patient_recording.dart';
import '../models/sensor_data.dart';
import 'patient_store.dart';

/// Batches validated sensor frames without changing the patient of a queued run.
class PatientRecorder extends ChangeNotifier {
  PatientRecorder(this.store);

  static const _readingLimit = 10000;
  static const _batchLimit = 100;
  final PatientStore store;
  final Queue<_RecordingBatch> _recordings = Queue();
  _RecordingBatch? _active;
  Timer? _timer;
  Future<void>? _writing;
  bool _disposed = false;
  bool _delayed = false;
  int _waitingCount = 0;

  PatientRecordingRef? get active => _active?.recording;
  int get waitingCount => _waitingCount;
  int get activeReadingCount => (_active?.nextSequence ?? 1) - 1;
  bool get isDelayed => _delayed;
  bool get atCapacity => _waitingCount >= _readingLimit;

  void activate(PatientRecordingRef recording) {
    final batch = _RecordingBatch(recording);
    _active = batch;
    _recordings.add(batch);
    _ensureTimer();
    _notify();
  }

  /// Returns false when the app needs to disconnect to protect buffered readings.
  bool add(SensorData sample, {required bool calibrated}) {
    final active = _active;
    if (active == null) return true;
    if (atCapacity) return false;
    active.readings.add(
      PatientReading(active.nextSequence++, sample, calibrated: calibrated),
    );
    _waitingCount++;
    return !atCapacity;
  }

  void endLink({PatientRecordingRef? draft}) {
    final active = _active;
    _active = null;
    if (active != null) active.ended = true;
    if (draft != null) _recordings.add(_RecordingBatch(draft)..ended = true);
    if (active == null && draft == null) return;
    _ensureTimer();
    unawaited(flush());
  }

  void sealDraft(PatientRecordingRef draft) {
    _recordings.add(_RecordingBatch(draft)..ended = true);
    _ensureTimer();
    unawaited(flush());
  }

  void _ensureTimer() {
    _timer ??= Timer.periodic(
      const Duration(seconds: 1),
      (_) => unawaited(flush()),
    );
  }

  Future<void> flush() => _writing ??= Future.microtask(_drain);

  Future<void> _drain() async {
    try {
      while (_recordings.isNotEmpty) {
        final batch = _recordings.first;
        if (batch.readings.isNotEmpty) {
          final readings = batch.readings
              .take(_batchLimit)
              .toList(growable: false);
          await store.append(batch.recording, readings);
          for (var count = 0; count < readings.length; count++) {
            batch.readings.removeFirst();
          }
          _waitingCount -= readings.length;
        } else if (batch.ended) {
          await store.end(batch.recording);
          _recordings.removeFirst();
        } else {
          break;
        }
      }
      _delayed = false;
    } catch (_) {
      // Keep the same sequences and recording on an unacknowledged write.
      _delayed = true;
    } finally {
      _writing = null;
      if (_recordings.isEmpty) {
        _timer?.cancel();
        _timer = null;
      }
      _notify();
    }
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    endLink();
    _disposed = true;
    _timer?.cancel();
    _timer = null;
    super.dispose();
  }
}

class _RecordingBatch {
  _RecordingBatch(this.recording);

  final PatientRecordingRef recording;
  final Queue<PatientReading> readings = Queue();
  int nextSequence = 1;
  bool ended = false;
}
