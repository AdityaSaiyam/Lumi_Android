import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

class Caption {
  Caption(this.emotion, this.text);
  final String? emotion;
  final String text;
}

String? _emotionForTag(String tag, Map<String, String> emotions) {
  final names = tag
      .split(RegExp(r'\s+and\s+|\s*[,/&]\s*', caseSensitive: false))
      .map((name) => name.trim().toLowerCase());
  for (final name in names) {
    final mapped = emotions[name];
    if (mapped != null) return mapped;
    if (name == 'cheerful' || name == 'chearful') return emotions['happy'];
  }
  return null;
}

List<Caption> parseCaptions(String text, Map<String, String> emotions) {
  final parts = <Caption>[];
  String? emotion;
  var start = 0;
  void add(String value) {
    if (value.trim().isNotEmpty) parts.add(Caption(emotion, value.trim()));
  }

  for (final match in RegExp(r'\[([^\[\]]+)\]').allMatches(text)) {
    final next = _emotionForTag(match[1]!, emotions);
    if (next == null) continue;
    add(text.substring(start, match.start));
    start = match.end;
    emotion = next;
  }
  add(text.substring(start));
  if (parts.isEmpty ||
      (emotion != null && text.substring(start).trim().isEmpty)) {
    parts.add(Caption(emotion, ''));
  }
  return parts;
}

class _Segment {
  _Segment(this.parts);
  final List<Caption> parts;
  final bytes = BytesBuilder(copy: false);
}

class _Cue {
  _Cue(this.start, this.end, this.caption);
  final int start;
  int end;
  final Caption caption;
}

class VoiceClient {
  static const channel = MethodChannel('lumi/voice');
  final state = ValueNotifier<String>('Calm');
  final connected = ValueNotifier<bool>(false);
  final _session = DateTime.now().microsecondsSinceEpoch;
  final _transcripts = <int, String>{};
  List<Map<String, String>> _history = [];
  Map<String, dynamic> _location = {
    for (final field in [
      'latitude',
      'longitude',
      'accuracy_meters',
      'city',
      'region',
      'country',
      'source',
      'precision',
      'timestamp',
    ])
      field: null,
  };

  Map<String, dynamic> _context() => {
    'chat_history': [
      // The server keeps twelve messages. Keep complete conversation pairs.
      {
        'role': 'system',
        'content': jsonEncode({'device_location': _location}),
      },
      ..._history.skip(max(0, _history.length - 10)),
    ],
  };

  final clock = Stopwatch()..start();
  final preRoll = Queue<Uint8List>();
  final cues = Queue<_Cue>();
  final segments = <int, _Segment>{};
  String rawReply = "";
  final emotions = <String, String>{};
  late String url;
  bool _disposed = false;
  bool configured = false,
      available = false,
      recordingTurn = false,
      waiting = false;
  bool connecting = false, finished = false, heardReply = false;
  int generation = 0, turn = 0, voiced = 0, quiet = 0;
  int submitted = 0, consumed = 0, lastActivity = 0;
  String mode = 'Calm', mood = 'Calm', caption = '';
  double floor = 110;
  WebSocket? socket;
  Timer? timer;
  _Cue? _visible;

  Future<void> start() async {
    channel.setMethodCallHandler((call) async {
      switch (call.method) {
        case 'location':
          _location = Map<String, dynamic>.from(call.arguments as Map);
          socket?.add(jsonEncode(_context()));
        case 'availability':
          _availability(call.arguments as bool);
        case 'mic':
          _mic(call.arguments as Uint8List);
        case 'position':
          _position(call.arguments as int);
        case 'audioFailed':
          _disconnect();
      }
    });
    final config = (await channel.invokeMapMethod<String, dynamic>('setup'))!;
    if (_disposed) return;
    url = config['url'];
    if (config['location'] is Map) {
      _location = Map<String, dynamic>.from(config['location']);
    }
    for (final name in (config['emotions'] as List).cast<String>()) {
      emotions[name.toLowerCase()] = name;
    }
    final recent = await channel.invokeListMethod<dynamic>('recent') ?? [];
    if (_disposed) return;
    _history = [
      for (final row in recent) ...[
        {'role': 'user', 'content': row['user'] as String},
        {'role': 'assistant', 'content': row['assistant'] as String},
      ],
    ];
    configured = true;
    _availability(config['available'] == true);
  }

  void _availability(bool enabled) {
    if (!configured || available == enabled) return;
    available = enabled;
    _disconnect();
    timer?.cancel();
    if (enabled) {
      _touch();
      timer = Timer.periodic(const Duration(milliseconds: 100), (_) => _tick());
      _connect();
    }
  }

  void clearHistory() {
    _history.clear();
    socket?.add(jsonEncode(_context()));
  }

  void dispose() {
    _disposed = true;
    configured = available = false;
    timer?.cancel();
    _disconnect();
    channel.setMethodCallHandler(null);
    connected.dispose();
    state.dispose();
  }

  void _touch() => lastActivity = clock.elapsedMilliseconds;

  void _tick() {
    final idle = clock.elapsedMilliseconds - lastActivity;
    if (idle >= 3000 && !waiting && !recordingTurn && mode != 'Calm') {
      _show('Calm', '', emotion: 'Calm');
    }
  }

  Future<void> _connect() async {
    if (!available || connecting || socket != null) return;
    connecting = true;
    final epoch = generation;
    try {
      var uri = Uri.parse(url.trim());
      final scheme = {'https': 'wss', 'http': 'ws'}[uri.scheme] ?? uri.scheme;
      uri = uri.replace(
        scheme: scheme,
        path: uri.path.isEmpty || uri.path == '/' ? '/ws' : uri.path,
      );
      final ws = await WebSocket.connect(uri.toString());
      if (epoch != generation) {
        await ws.close();
        return;
      }
      socket = ws;
      ws.add(jsonEncode(_context()));
      connected.value = true;
      ws.pingInterval = const Duration(seconds: 8);
      ws.listen(
        (data) {
          if (socket != ws) return;
          if (data is String) {
            final event = jsonDecode(data);
            if (event is Map && event['client_turn_id'] == turn) _event(event);
          } else if (data is Uint8List) {
            _binary(data);
          }
        },
        onDone: () {
          if (socket == ws) _disconnect();
        },
        onError: (Object _) {
          if (socket == ws) _disconnect();
        },
        cancelOnError: true,
      );
      await channel.invokeMethod<void>('capture');
    } catch (_) {
      if (epoch == generation) _disconnect();
    } finally {
      if (epoch == generation) connecting = false;
    }
  }

  void _disconnect() {
    generation++;
    final epoch = generation;
    connecting = false;
    final ws = socket;
    socket = null;
    connected.value = false;
    _transcripts.clear();
    ws?.close();
    channel.invokeMethod<void>('stop');
    cues.clear();
    segments.clear();
    preRoll.clear();
    _visible = null;
    submitted = consumed = voiced = quiet = 0;
    finished = waiting = heardReply = recordingTurn = false;
    _show('Calm', '', emotion: 'Calm');
    if (available) {
      Timer(const Duration(seconds: 1), () {
        if (epoch == generation) _connect();
      });
    }
  }

  void _show(String state, String text, {String? emotion}) {
    if (mode == state &&
        caption == text &&
        (emotion == null || emotion == mood)) {
      return;
    }
    mode = state;
    this.state.value = state;
    caption = text;
    mood = emotion ?? mood;
    channel.invokeMethod<void>('view', [mode, mood, caption]);
  }

  void _mic(Uint8List data) {
    final ws = socket;
    if (ws == null || waiting || submitted > consumed) return;
    final frame = ByteData.sublistView(data);
    double power = 0;
    for (var i = 0; i + 1 < data.length; i += 2) {
      final s = frame.getInt16(i, Endian.little);
      power += s * s;
    }
    final rms = sqrt(power / max(1, data.length ~/ 2));
    final active = rms > max(330, floor * 3);
    if (!active) floor += (rms - floor) * 0.035;
    if (!recordingTurn) {
      preRoll.add(data);
      if (preRoll.length > 35) preRoll.removeFirst();
      voiced = active ? voiced + data.length ~/ 2 : 0;
      if (voiced < 2400) return; // 150 ms at 16 kHz
      recordingTurn = true;
      heardReply = finished = false;
      turn++;
      _transcripts.clear();
      rawReply = "";
      ws.add(
        jsonEncode({
          'type': 'start_of_turn',
          ..._context(),
          'turn_id': turn,
          'input_mode': 'push_button',
        }),
      );
      for (final block in preRoll) {
        ws.add(block);
      }
      preRoll.clear();
      _show('Listening', '');
    } else {
      ws.add(data);
    }
    _touch();
    quiet = active ? 0 : quiet + data.length ~/ 2;
    if (quiet >= 8000) {
      ws.add(
        jsonEncode({
          'type': 'end_of_turn',
          'turn_id': turn,
          'input_mode': 'push_button',
          'speech_detected': true,
          'reason': 'silence',
          'silence_duration_ms': quiet ~/ 16,
        }),
      );
      recordingTurn = false;
      waiting = true;
      voiced = quiet = 0;
      _show('Thinking', caption);
    }
  }

  int _key(int sentence, int segment) =>
      ((sentence & 0xffff) << 16) | (segment & 0xffff);

  void _event(Map event) {
    switch (event['type']) {
      case 'stt_partial':
        if (!heardReply && (recordingTurn || waiting)) {
          _show(
            mode,
            parseCaptions(
              event['text'] as String,
              emotions,
            ).map((p) => p.text).join(' '),
          );
        }
      case 'llm_started':
        final id = event['sentence_id'];
        final text = event['transcript'];
        if (id is int && text is String && text.trim().isNotEmpty) {
          _transcripts[id] = text;
          _show('Thinking', text);
        }
      case 'llm_finished':
        final id = event['sentence_id'];
        final reply = event['response_text'];
        final transcript = _transcripts.remove(id);
        if (transcript != null && reply is String && reply.trim().isNotEmpty) {
          _history.addAll([
            {'role': 'user', 'content': transcript},
            {'role': 'assistant', 'content': reply},
          ]);
          if (_history.length > 12) {
            _history.removeRange(0, _history.length - 12);
          }
          channel.invokeMethod<void>('append', [
            '$_session-$turn-$id',
            transcript,
            reply,
          ]);
        }
      case 'llm_token':
        rawReply += event['token'] as String;
      case 'tts_segment_start':
        heardReply = true;
        segments[_key(event['sentence_id'], event['segment_id'])] = _Segment(
          _segmentCaptions(event['text'] as String),
        );
      case 'tts_finished':
      case 'turn_rejected':
      case 'turn_ignored':
      case 'error':
        finished = true;
        _maybeFinish();
      case 'stt_error':
        if (event.containsKey('sentence_id')) {
          finished = true;
          _maybeFinish();
        }
    }
  }

  // The server's TTS normalizer removes square brackets. Recover confirmed
  // tags from the raw token stream while preserving its normalized spoken text.
  List<Caption> _segmentCaptions(String text) {
    final token = RegExp(r'\[[^\[\]]+\]|[\p{L}\p{N}]+', unicode: true);
    final raw = token.allMatches(rawReply).toList();
    final spoken = token.allMatches(text).toList();
    var cursor = 0, copied = 0, used = 0;
    final restored = StringBuffer();
    for (final word in spoken) {
      final value = word[0]!.toLowerCase();
      while (cursor < raw.length) {
        final entry = raw[cursor];
        final label = entry[0]!;
        final emotion = label.startsWith('[')
            ? _emotionForTag(label.substring(1, label.length - 1), emotions)
            : null;
        if (emotion != null) {
          restored.write(text.substring(copied, word.start));
          restored.write('[$emotion] ');
          copied = word.start;
          used = entry.end;
          cursor++;
          if (value == emotion.toLowerCase() || value == label.toLowerCase()) {
            copied = word.end;
            break;
          }
          continue;
        }
        if (label.toLowerCase() == value) {
          used = entry.end;
          cursor++;
        } else {
          // Expanded numbers/acronyms can change word counts. Resynchronize
          // at the next common word without skipping an emotion boundary.
          var next = cursor + 1;
          while (next < raw.length &&
              next <= cursor + 4 &&
              !raw[next][0]!.startsWith('[') &&
              raw[next][0]!.toLowerCase() != value) {
            next++;
          }
          if (next < raw.length && raw[next][0]!.toLowerCase() == value) {
            used = raw[next].end;
            cursor = next + 1;
          }
        }
        break;
      }
    }
    rawReply = rawReply.substring(used);
    restored.write(text.substring(copied));
    return parseCaptions(restored.toString(), emotions);
  }

  void _binary(Uint8List data) {
    if (data.length < 6 || data.length.isOdd) return;
    final header = ByteData.sublistView(data);
    final key = _key(
      header.getUint16(0, Endian.little),
      header.getUint16(2, Endian.little),
    );
    final segment = segments[key];
    if (segment == null) return;
    final pcm = Uint8List.sublistView(data, 6);
    if (pcm.isEmpty) {
      segments.remove(key);
      if (segment.bytes.isNotEmpty) {
        _queue(segment.bytes.takeBytes(), segment.parts);
      }
      _maybeFinish();
    } else if (segment.parts.length == 1) {
      _queue(pcm, segment.parts);
    } else {
      // The protocol has segment timing only. Divide a multi-tag segment once
      // its duration is known, using the relative lengths of its spoken spans.
      segment.bytes.add(pcm);
    }
  }

  void _queue(Uint8List pcm, List<Caption> parts) {
    final frames = pcm.length ~/ 2;
    final total = parts.fold<int>(0, (n, p) => n + max(1, p.text.runes.length));
    var weight = 0, start = submitted;
    for (final part in parts) {
      weight += max(1, part.text.runes.length);
      final end = submitted + frames * weight ~/ total;
      if (end > start) {
        if (cues.isNotEmpty && identical(cues.last.caption, part)) {
          cues.last.end = end;
        } else {
          cues.add(_Cue(start, end, part));
        }
      }
      start = end;
    }
    submitted += frames;
    final epoch = generation;
    channel.invokeMethod<void>('pcm', pcm).catchError((Object _) {
      if (generation == epoch) _disconnect();
    });
  }

  void _position(int position) {
    if (position <= consumed || position > submitted) return;
    consumed = position;
    _touch();
    while (cues.isNotEmpty && cues.first.end <= consumed) {
      cues.removeFirst();
    }
    if (cues.isEmpty) {
      _visible = null;
      _show('Idle', '');
      _maybeFinish();
    } else if (!identical(_visible, cues.first) &&
        consumed >= cues.first.start) {
      _visible = cues.first;
      final part = _visible!.caption;
      if (part.emotion != null) debugPrint('[${part.emotion}]');
      _show('Speaking', part.text, emotion: part.emotion);
    }
  }

  void _maybeFinish() {
    if (!finished || segments.isNotEmpty || submitted > consumed) return;
    waiting = false;
    if (!recordingTurn) _show('Idle', '');
  }
}
