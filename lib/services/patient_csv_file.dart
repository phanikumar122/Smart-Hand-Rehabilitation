import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

Future<Uri?> savePatientCsv(String fileName, Stream<Uint8List> contents) =>
    savePatientFile(fileName, contents, mimeType: 'text/csv');

Future<Uri?> savePatientSvg(String fileName, Stream<Uint8List> contents) =>
    savePatientFile(fileName, contents, mimeType: 'image/svg+xml');

Future<Uri?> savePatientFile(
  String fileName,
  Stream<Uint8List> contents, {
  required String mimeType,
}) async {
  if (FilePicker.supportsSaveFileFromStream) {
    return FilePicker.saveFileFromStream(
      fileName: fileName,
      mimeType: mimeType,
      data: contents,
    );
  }

  final bytes = BytesBuilder(copy: false);
  await for (final chunk in contents) {
    bytes.add(chunk);
  }
  final saved = await FilePicker.saveFile(
    fileName: fileName,
    mimeType: mimeType,
    bytes: bytes.takeBytes(),
  );
  // The web download returns null after handing the file to the browser.
  return saved ?? (kIsWeb ? Uri(path: fileName) : null);
}
