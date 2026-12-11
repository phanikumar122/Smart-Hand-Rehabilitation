import 'package:flutter/widgets.dart';
import 'package:flutter_classic_bluetooth/flutter_classic_bluetooth.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_glove_app/main.dart' as application;
import 'package:smart_glove_app/providers/glove_data_provider.dart';
import 'package:smart_glove_app/screens/connection_screen.dart';

import 'support/bluetooth_radio.dart';

void main() {
  testWidgets('Android startup opts into patient recording with an API URL', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final originalPlatform = FlutterClassicBluetoothPlatform.instance;
    final radio = BluetoothRadio();
    FlutterClassicBluetoothPlatform.instance = radio;
    addTearDown(() async {
      FlutterClassicBluetoothPlatform.instance = originalPlatform;
      await radio.close();
    });

    await application.main();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 650));
    await tester.pumpAndSettle();

    final provider = tester
        .element(find.byType(ConnectionScreen))
        .read<GloveDataProvider>();
    const apiConfigured = String.fromEnvironment('SMART_GLOVE_API_URL') != '';
    expect(provider.patientRecorder != null, apiConfigured);
    expect(
      find.text('Patient history'),
      apiConfigured ? findsOneWidget : findsNothing,
    );
    await tester.pumpWidget(const SizedBox());
  });
}
