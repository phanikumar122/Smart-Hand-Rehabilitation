import 'package:flutter_classic_bluetooth/flutter_classic_bluetooth.dart';

import 'glove_connection.dart';

bool get browserSerialAvailable => false;

Future<GloveConnection> connectBrowserGlove(BtcDevice device) async {
  throw UnsupportedError('Web Serial requires a supported browser.');
}
