import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:smart_glove_app/l10n/generated/app_localizations.dart';
import 'package:smart_glove_app/models/patient_recording.dart';
import 'package:smart_glove_app/screens/patient_history_view.dart';
import 'package:smart_glove_app/services/patient_csv_file.dart';
import 'package:smart_glove_app/services/patient_store.dart';

const fixtureSvg =
    '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L1 1">'
    '<animate attributeName="d" dur="1s" values="M0 0L1 1;M0 0L2 2"/>'
    '</path></svg>';
const ref = PatientRecordingRef(
  id: '3632fb96-6540-4365-b69a-e4672989104a',
  patientId: 'PAT-001',
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final api = MySqlPatientStore(
    baseUrl: Uri.parse('https://glove.example.test'),
  );

  test('SVG download sends the selected patient and recording and preserves file bytes', () async {
    final result = await http.runWithClient(
      () => utf8.decoder.bind(api.exportAnimation(ref)).join(),
      () => MockClient((request) async {
        expect(request.method, 'POST');
        expect(request.url.path, '/api/recordings/${ref.id}/animation.svg');
        expect(jsonDecode(request.body), {'patientId': 'PAT-001'});
        expect(request.headers['Accept'], 'image/svg+xml');
        return http.Response(
          fixtureSvg,
          200,
          headers: {'content-type': 'image/svg+xml; charset=utf-8'},
        );
      }),
    );
    expect(result, fixtureSvg);
  });

  test('SVG download rejects missing sessions, HTML errors and interrupted transfers', () async {
    for (final response in [
      http.Response('not found', 404),
      http.Response(
        '<html>Login</html>',
        200,
        headers: {'content-type': 'text/html'},
      ),
    ]) {
      await http.runWithClient(
        () => expectLater(
          api.exportAnimation(ref).drain<void>(),
          throwsA(isA<PatientStoreException>()),
        ),
        () => MockClient((_) async => response),
      );
    }
    await http.runWithClient(
      () => expectLater(
        api.exportAnimation(ref).drain<void>(),
        throwsA(isA<PatientStoreConnectionException>()),
      ),
      () => MockClient((_) async => throw http.ClientException('Disconnected')),
    );
  });

  for (final streamed in [true, false]) {
    test(
      'saves SVG with correct MIME and extension through ${streamed ? 'streamed native' : 'buffered'} file saving',
      () async {
        final previous = FilePickerPlatform.instance;
        final picker = _Picker(streamed);
        FilePickerPlatform.instance = picker;
        addTearDown(() => FilePickerPlatform.instance = previous);
        final contents = Stream.fromIterable([
          Uint8List.fromList(utf8.encode(fixtureSvg.substring(0, 40))),
          Uint8List.fromList(utf8.encode(fixtureSvg.substring(40))),
        ]);
        expect(
          await savePatientSvg('hand-animation.svg', contents),
          Uri.file('hand-animation.svg'),
        );
        expect(picker.name, 'hand-animation.svg');
        expect(picker.mime, 'image/svg+xml');
        expect(picker.contents, fixtureSvg);
        picker.cancel = true;
        expect(
          await savePatientSvg('cancel.svg', const Stream.empty()),
          isNull,
        );
        picker.cancel = false;
        await expectLater(
          savePatientSvg(
            'failed.svg',
            Stream.error(StateError('Transfer failed')),
          ),
          throwsStateError,
        );
      },
    );
  }

  testWidgets(
    'each recording exports its own SVG and handles saving, cancellation and failure',
    (tester) async {
      final store = _Store();
      final gate = Completer<Uri?>();
      final files = <(String, String)>[];
      var failSave = false, cancel = false;
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: PatientHistoryView(
              store: store,
              saveSvg: (name, contents) async {
                files.add((name, await utf8.decoder.bind(contents).join()));
                if (failSave) throw StateError('Storage unavailable');
                if (cancel) return null;
                return gate.future;
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final input = find.byType(TextField);
      await tester.enterText(input, 'PAT-001');
      await tester.tap(find.text('Load recordings'));
      await tester.pumpAndSettle();
      final first = find.byKey(const ValueKey('export-animation-first'));
      final second = find.byKey(const ValueKey('export-animation-second'));
      await tester.ensureVisible(first);
      await tester.tap(first);
      await tester.pump();
      expect(tester.widget<TextField>(input).enabled, isFalse);
      expect(tester.widget<OutlinedButton>(second).onPressed, isNull);
      expect(store.exported.single.id, 'first');
      expect(store.exported.single.patientId, 'PAT-001');
      gate.complete(Uri.file('first.svg'));
      await tester.pumpAndSettle();
      expect(
        find.text('Hand animation SVG saved. Open it in a browser to play.'),
        findsOneWidget,
      );
      expect(
        files.single.$1,
        'patient-PAT-001-recording-first-hand-animation.svg',
      );
      expect(files.single.$2, fixtureSvg);
      cancel = true;
      await tester.ensureVisible(second);
      await tester.tap(second);
      await tester.pumpAndSettle();
      expect(store.exported.last.id, 'second');
      expect(
        find.text('Hand animation SVG saved. Open it in a browser to play.'),
        findsNothing,
      );
      failSave = true;
      await tester.tap(second);
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Couldn’t export the hand animation. Check the connection and try again.',
        ),
        findsOneWidget,
      );
      await tester.ensureVisible(input);
      await tester.enterText(input, 'PAT-002');
      await tester.pump();
      expect(find.text('Export hand animation'), findsNothing);
      expect(
        find.text(
          'Couldn’t export the hand animation. Check the connection and try again.',
        ),
        findsNothing,
      );
      await tester.ensureVisible(find.text('Load recordings'));
      await tester.tap(find.text('Load recordings'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(first);
      await tester.tap(first);
      await tester.pumpAndSettle();
      expect(store.exported.last.patientId, 'PAT-002');
    },
  );
}

class _Store implements PatientStore, PatientAnimationStore {
  final exported = <PatientRecordingRef>[];
  @override
  Future<List<PatientRecordingSummary>> history(String patientId) async => [
    for (final id in ['first', 'second'])
      PatientRecordingSummary(
        id: id,
        startedAt: DateTime.utc(2026),
        endedAt: DateTime.utc(2026, 1, 1, 0, 1),
        readingCount: 10,
      ),
  ];
  @override
  Stream<Uint8List> exportAnimation(PatientRecordingRef recording) {
    exported.add(recording);
    return Stream.value(Uint8List.fromList(utf8.encode(fixtureSvg)));
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Picker extends FilePickerPlatform {
  _Picker(this.streamed);
  final bool streamed;
  bool cancel = false;
  String? name, mime, contents;
  @override
  bool get supportsSaveFileFromStream => streamed;
  Future<Uri?> _save(
    String fileName,
    String mimeType,
    Stream<Uint8List> data,
  ) async {
    name = fileName;
    mime = mimeType;
    if (cancel) return null;
    contents = await utf8.decoder.bind(data).join();
    return Uri.file(fileName);
  }

  @override
  Future<Uri?> saveFileFromStream({
    required String fileName,
    required Stream<Uint8List> data,
    required String mimeType,
    String? dialogTitle,
    String? initialDirectory,
    Function(FilePickerStatus)? onFileSaving,
    DarwinOptions darwinOptions = const DarwinOptions(),
    WindowsOptions windowsOptions = const WindowsOptions(),
    LinuxOptions linuxOptions = const LinuxOptions(),
    WebOptions webOptions = const WebOptions(),
  }) => _save(fileName, mimeType, data);
  @override
  Future<Uri?> saveFile({
    required String fileName,
    required Uint8List bytes,
    required String mimeType,
    String? dialogTitle,
    String? initialDirectory,
    List<String>? allowedExtensions,
    Function(FilePickerStatus)? onFileSaving,
    DarwinOptions darwinOptions = const DarwinOptions(),
    WindowsOptions windowsOptions = const WindowsOptions(),
    LinuxOptions linuxOptions = const LinuxOptions(),
    WebOptions webOptions = const WebOptions(),
  }) => _save(fileName, mimeType, Stream.value(bytes));
}
