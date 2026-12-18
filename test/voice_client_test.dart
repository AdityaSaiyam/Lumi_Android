import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:test_v1/voice_client.dart';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = binding.defaultBinaryMessenger;
  const codec = StandardMethodCodec();

  test(
    'VAD opens a turn and queued segments change expression at playback',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final connection = server.transform(WebSocketTransformer()).first;
      final capture = Completer<void>();
      final closed = Completer<void>();
      final views = <List>[];
      final saved = <List>[];
      final previous = {
        'user': 'Earlier question',
        'assistant': 'Earlier answer',
      };
      var audioBytes = 0;
      messenger.setMockMethodCallHandler(VoiceClient.channel, (call) async {
        switch (call.method) {
          case 'recent':
            return [previous];
          case 'append':
            saved.add(call.arguments as List);
          case 'close':
            closed.complete();
          case 'setup':
            return {
              'available': true,
              'emotions': ['Calm', 'Happy', 'Sad'],
              'url': 'ws://127.0.0.1:${server.port}/ws',
            };
          case 'capture':
            capture.complete();
          case 'pcm':
            audioBytes += (call.arguments as Uint8List).length;
          case 'view':
            views.add(call.arguments as List);
        }
        return null;
      });
      Future<void> event(String method, Object value) async {
        final done = Completer<void>();
        await messenger.handlePlatformMessage(
          VoiceClient.channel.name,
          codec.encodeMethodCall(MethodCall(method, value)),
          (_) => done.complete(),
        );
        await done.future;
      }

      addTearDown(() async {
        await event('availability', false);
        await server.close(force: true);
        messenger.setMockMethodCallHandler(VoiceClient.channel, null);
      });
      await VoiceClient().start();
      final ws = await connection;
      final end = Completer<void>();
      var startCount = 0, inputBytes = 0;
      final contextUpdates = <Map>[];
      final fix = {
        'latitude': 12.5,
        'longitude': 30.0,
        'accuracy_meters': 24.0,
        'city': null,
        'region': null,
        'country': null,
        'source': 'gps',
        'precision': 'precise',
        'timestamp': '2026-01-01T12:00:00.000Z',
      };
      ws.listen((frame) {
        if (frame is List<int>) {
          inputBytes += frame.length;
          return;
        }
        final message = jsonDecode(frame);
        if (message['chat_history'] != null) {
          final context = message['chat_history'].first;
          expect(context['role'], 'system');
          contextUpdates.add(
            jsonDecode(context['content'])['device_location'] as Map,
          );
        }
        if (message['type'] == 'start_of_turn') {
          startCount++;
          expect(message['chat_history'].skip(1), [
            {'role': 'user', 'content': previous['user']},
            {'role': 'assistant', 'content': previous['assistant']},
          ]);
        }
        if (message['type'] == 'end_of_turn') end.complete();
      });
      await capture.future;
      await event('location', fix);
      final voice = Uint8List(640)..fillRange(0, 640, 12);
      for (var i = 0; i < 7; i++) {
        await event('mic', voice);
      }
      expect(views, isEmpty);
      await event('mic', voice);
      expect(views.last.first, 'Listening');
      for (var i = 0; i < 25; i++) {
        await event('mic', Uint8List(640));
      }
      await end.future;
      expect(
        contextUpdates.first.values.every((value) => value == null),
        isTrue,
      );
      expect(contextUpdates.skip(1), [fix, fix]);
      expect(startCount, 1);
      expect(inputBytes, 33 * 640);
      expect(views.last.first, 'Thinking');
      void send(String type, Map fields) =>
          ws.add(jsonEncode({'type': type, 'client_turn_id': 1, ...fields}));
      send('stt_partial', {'text': 'hello'});
      send('llm_started', {'sentence_id': 0, 'transcript': 'hello'});
      send('llm_token', {'token': '[Hap'});
      send('llm_token', {'token': 'py] Good morning. [Sad] It rained.'});
      for (var id = 0; id < 2; id++) {
        send('tts_segment_start', {
          'sentence_id': 0,
          'segment_id': id,
          'text': id == 0 ? 'Good morning.' : 'It rained.',
        });
        final pcm = Uint8List(4806)..[2] = id;
        ws.add(pcm);
        ws.add(Uint8List(6)..[2] = id);
      }
      for (var i = 0; i < 2; i++) {
        send('llm_finished', {
          'sentence_id': 0,
          'response_text': 'Good morning. It rained.',
        });
      }
      send('tts_finished', {});
      final timeout = Stopwatch()..start();
      while (audioBytes < 9600 && timeout.elapsedMilliseconds < 3000) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
      expect(audioBytes, 9600);
      expect(views.last.last, 'hello');
      await event('position', 12);
      expect(views.last, ['Speaking', 'Happy', 'Good morning.']);
      await event('position', 2401);
      expect(views.last, ['Speaking', 'Sad', 'It rained.']);
      await event('position', 4800);
      expect(views.last, ['Idle', 'Sad', '']);
      await Future<void>.delayed(const Duration(milliseconds: 3300));
      expect(views.last, ['Calm', 'Calm', '']);
      await Future<void>.delayed(const Duration(seconds: 12));
      expect(closed.isCompleted, isFalse);
      expect(saved.single.skip(1), ['hello', 'Good morning. It rained.']);
    },
  );
}
