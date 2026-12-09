import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:flutter_classic_bluetooth/flutter_classic_bluetooth.dart';
import 'package:web/web.dart' as web;

import 'glove_connection.dart';

@JS('navigator.serial')
external _Serial? get _serial;

extension type _Serial._(JSObject _) implements JSObject {
  external JSPromise<_SerialPort?> requestPort(
    _SerialPortRequestOptions options,
  );
}

extension on JSPromise<_SerialPort?> {
  @JS('catch')
  external JSPromise<_SerialPort?> onRejection(JSFunction handler);
}

extension type _SerialPortRequestOptions._(JSObject _) implements JSObject {
  external factory _SerialPortRequestOptions({
    required JSArray<_SerialPortFilter> filters,
  });
}

extension type _SerialPortFilter._(JSObject _) implements JSObject {
  external factory _SerialPortFilter({required int bluetoothServiceClassId});
}

extension type _SerialOptions._(JSObject _) implements JSObject {
  external factory _SerialOptions({required int baudRate});
}

extension type _SerialPort._(JSObject _) implements JSObject {
  external JSPromise<JSAny?> open(_SerialOptions options);
  external JSPromise<JSAny?> close();
  external web.ReadableStream? get readable;
  external web.WritableStream? get writable;
}

bool get browserSerialAvailable =>
    web.window.isSecureContext && _serial != null;

Future<GloveConnection> connectBrowserGlove(BtcDevice device) async {
  final serial = _serial;
  if (serial == null) {
    throw UnsupportedError('Web Serial requires a supported browser.');
  }
  final port = await serial
      .requestPort(
        _SerialPortRequestOptions(
          // Bluetooth Classic Serial Port Profile used by the HC-05 and HC-06.
          filters: [_SerialPortFilter(bluetoothServiceClassId: 0x1101)].toJS,
        ),
      )
      .onRejection(
        ((web.DOMException error) {
          if (error.name == 'NotFoundError') return null;
          throw StateError(error.message);
        }).toJS,
      )
      .toDart;
  if (port == null) throw const GloveSelectionCancelled();

  await port.open(_SerialOptions(baudRate: 9600)).toDart;
  final readable = port.readable;
  final writable = port.writable;
  if (readable == null || writable == null) {
    await port.close().toDart;
    throw StateError('The glove serial streams are unavailable.');
  }
  return _BrowserGloveConnection(
    port,
    readable.getReader() as web.ReadableStreamDefaultReader,
    writable.getWriter(),
  );
}

class _BrowserGloveConnection implements GloveConnection {
  _BrowserGloveConnection(this._port, this._reader, this._writer) {
    _input.onListen = _read;
  }

  final _SerialPort _port;
  final web.ReadableStreamDefaultReader _reader;
  final web.WritableStreamDefaultWriter _writer;
  final _input = StreamController<Uint8List>();
  Future<void>? _closing;

  @override
  Stream<Uint8List> get input => _input.stream;

  // A closed or failed readable stream signals a lost link to the provider.
  @override
  Stream<BtcConnectionState> get states => const Stream.empty();

  Future<void> _read() async {
    try {
      while (_closing == null) {
        final result = await _reader.read().toDart;
        if (_closing != null || result.done) break;
        _input.add((result.value as JSUint8Array).toDart);
      }
    } catch (error, stack) {
      if (_closing == null) _input.addError(error, stack);
    } finally {
      unawaited(_input.close());
    }
  }

  @override
  Future<void> write(Uint8List bytes) async {
    await _writer.write(bytes.toJS).toDart;
  }

  @override
  Future<void> flush() async {}

  @override
  Future<void> close() => _closing ??= _closePort();

  Future<void> _closePort() async {
    // Unlock both streams so SerialPort.close() can stop pending I/O.
    _reader.releaseLock();
    _writer.releaseLock();
    unawaited(_input.close());
    await _port.close().toDart;
  }
}
