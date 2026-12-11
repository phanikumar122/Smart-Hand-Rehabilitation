import 'dart:async';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:smart_glove_app/models/patient_profile.dart';
import 'package:smart_glove_app/models/patient_recording.dart';
import 'package:smart_glove_app/services/patient_store.dart';

void main() {
  const recording = PatientRecordingRef(
    id: '3632fb96-6540-4365-b69a-e4672989104a',
    patientId: 'DEMO-01',
  );
  const profile = PatientProfile(
    patientId: 'DEMO-01',
    name: 'Demo patient',
    phone: '0000000000',
    area: 'Demo area',
    city: 'Demo city',
    state: 'Demo state',
  );
  final store = MySqlPatientStore(
    baseUrl: Uri.parse('https://smart-glove.test'),
  );

  Future<void> save(Future<http.Response> Function(http.Request) handle) =>
      http.runWithClient(
        () => store.open(recording, profile),
        () => MockClient(handle),
      );

  test('intake waits beyond the usual request timeout for a save', () {
    fakeAsync((clock) {
      var saved = false;
      unawaited(
        save((_) async {
          await Future<void>.delayed(const Duration(seconds: 8));
          return http.Response('', 204);
        }).then<void>((_) {
          saved = true;
        }),
      );
      clock.elapse(const Duration(seconds: 8));
      expect(saved, isTrue);
    });
  });

  test(
    'intake retries a lost reply with the same recording and profile',
    () async {
      final attempts = <http.Request>[];
      await save((request) async {
        attempts.add(request);
        if (attempts.length == 1) throw TimeoutException('Lost save reply');
        return http.Response('', 204);
      });

      expect(attempts, hasLength(2));
      expect(attempts.first.method, 'PUT');
      expect(attempts.last.method, attempts.first.method);
      expect(attempts.last.url, attempts.first.url);
      expect(attempts.last.body, attempts.first.body);
    },
  );

  test('intake retries a connection failure only once', () async {
    var attempts = 0;
    await expectLater(
      save((_) async {
        attempts++;
        throw http.ClientException('Connection lost');
      }),
      throwsA(isA<PatientStoreConnectionException>()),
    );
    expect(attempts, 2);
  });

  test('intake does not retry when server access is denied', () async {
    var attempts = 0;
    await expectLater(
      save((_) async {
        attempts++;
        return http.Response('Access denied', 403);
      }),
      throwsA(
        isA<PatientStoreException>().having(
          (e) => e.statusCode,
          'HTTP status',
          403,
        ),
      ),
    );
    expect(attempts, 1);
  });
}
