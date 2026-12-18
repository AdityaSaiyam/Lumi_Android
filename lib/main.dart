import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';

import 'halo.dart';
import 'onboarding.dart';
import 'startup.dart';
import 'voice_client.dart';

void main() => runApp(
  MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      brightness: Brightness.dark,
      scaffoldBackgroundColor: Colors.black,
      colorScheme: const ColorScheme.dark(
        primary: lavender,
        onPrimary: Colors.black,
        surface: Colors.black,
        onSurface: ivory,
      ),
    ),
    home: const LumiApp(),
  ),
);

class LumiApp extends StatefulWidget {
  const LumiApp({super.key});
  @override
  State<LumiApp> createState() => _LumiAppState();
}

class _LumiAppState extends State<LumiApp> with WidgetsBindingObserver {
  final voice = VoiceClient();
  Map settings = {};
  int page = 0;
  bool loaded = false, ready = false, busy = false;
  String? loadError;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  Future<void> _load() async {
    try {
      final (_, value) = await (
        voice.start(),
        appChannel.invokeMapMethod('state'),
      ).wait;
      if (value == null) throw StateError('Missing application state');
      if (mounted) {
        setState(() {
          settings = value;
          page = (value['page'] as int).clamp(0, 5);
          loaded = true;
        });
      }
    } catch (_) {
      if (mounted) setState(() => loadError = 'Unable to initialize Lumi.');
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && loaded) _refresh();
  }

  Future<void> _refresh() async {
    final value = (await appChannel.invokeMapMethod('state'))!;
    if (mounted) setState(() => settings = value);
  }

  Future<void> _request(String name) async {
    if (busy) return;
    busy = true;
    try {
      if (settings[name] == 'Blocked') {
        await appChannel.invokeMethod<void>('appSettings');
      } else {
        await appChannel.invokeMethod('permission', name);
        await _refresh();
      }
    } finally {
      busy = false;
    }
  }

  Future<void> _setting(String name, bool value) async {
    await appChannel.invokeMethod(name, value);
    await _refresh();
  }

  Future<void> _go(int next) async {
    setState(() => page = next);
    await appChannel.invokeMethod<void>('page', next);
  }

  Future<void> _complete() async {
    await appChannel.invokeMethod<void>('complete');
    await _refresh();
  }

  Future<void> _toggle() async {
    if (settings['mic'] != 'Granted') {
      await _request('mic');
      if (settings['mic'] == 'Granted') await _setting('auto', true);
    } else {
      await _setting('auto', settings['auto'] != true);
    }
  }

  Future<void> _showRoute(Widget page) async {
    await appChannel.invokeMethod<void>('covered', true);
    try {
      if (mounted) {
        await Navigator.of(context)
            .push(MaterialPageRoute<void>(builder: (_) => page));
      }
    } finally {
      await appChannel.invokeMethod<void>('covered', false);
    }
  }

  Future<void> _settings() => _showRoute(_Settings(onChange: _refresh));
  Future<void> _history() => _showRoute(_History(onClear: voice.clearHistory));

  @override
  void dispose() {
    voice.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!loaded) {
      return Scaffold(
        body: Center(
          child: loadError == null
              ? null
              : TextButton(onPressed: _load, child: Text('$loadError Retry')),
        ),
      );
    }
    if (settings['completed'] != true) {
      return Onboarding(
        page: page,
        settings: settings,
        go: _go,
        request: _request,
        setIp: (v) => _setting('ip', v),
        complete: _complete,
      );
    }
    final muted = settings['mic'] != 'Granted' || settings['auto'] != true;
    return Scaffold(
      body: Stack(
        fit: StackFit.expand,
        children: [
          const _Face(),
          if (ready)
            SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(10),
                child: Stack(
                  children: [
                    Align(
                      alignment: Alignment.topLeft,
                      child: IconButton(
                        tooltip: 'History',
                        onPressed: _history,
                        icon: const Icon(Icons.history, size: 20),
                      ),
                    ),
                    Align(
                      alignment: Alignment.topRight,
                      child: IconButton(
                        tooltip: 'Settings',
                        onPressed: _settings,
                        icon: const Icon(Icons.settings_outlined, size: 20),
                      ),
                    ),
                    Align(
                      alignment: Alignment.bottomRight,
                      child: IconButton(
                        tooltip: 'Keyboard',
                        icon: const Icon(Icons.keyboard_outlined, size: 20),
                        onPressed: () => ScaffoldMessenger.of(context)
                            .showSnackBar(
                              const SnackBar(
                                content: Text(
                                  'Typed messages are unavailable on this server.',
                                ),
                              ),
                            ),
                      ),
                    ),
                    Align(
                      alignment: Alignment.bottomCenter,
                      child: ListenableBuilder(
                        listenable: Listenable.merge([
                          voice.state,
                          voice.connected,
                        ]),
                        builder: (context, _) {
                          final listening = voice.state.value == 'Listening';
                          final color = muted
                              ? const Color(0xffe08a82)
                              : listening
                              ? const Color(0xff74d7c0)
                              : ivory;
                          return Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (muted || listening || !voice.connected.value)
                                Text(
                                  muted
                                      ? 'Mic off'
                                      : listening
                                      ? 'Listening'
                                      : 'Connecting…',
                                  style: TextStyle(fontSize: 12, color: color),
                                ),
                              if (voice.state.value == 'Thinking')
                                const _ThinkingDot()
                              else
                                Container(
                                  width: 24,
                                  height: 2,
                                  color: listening
                                      ? color
                                      : const Color(0xff333333),
                                ),
                              IconButton(
                                tooltip: muted
                                    ? 'Enable microphone'
                                    : 'Mute microphone',
                                onPressed: _toggle,
                                icon: Icon(
                                  muted
                                      ? Icons.mic_off_outlined
                                      : Icons.mic_none,
                                  size: 20,
                                  color: color,
                                ),
                              ),
                            ],
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
          if (!ready)
            Startup(
              server: voice.url,
              onReady: () {
                setState(() => ready = true);
                appChannel.invokeMethod<void>('activate');
              },
            ),
        ],
      ),
    );
  }
}

class _Face extends StatelessWidget {
  const _Face();
  @override
  Widget build(BuildContext context) => PlatformViewLink(
    viewType: 'lumi-face',
    surfaceFactory: (context, controller) => AndroidViewSurface(
      controller: controller as AndroidViewController,
      gestureRecognizers: const {},
      hitTestBehavior: PlatformViewHitTestBehavior.opaque,
    ),
    onCreatePlatformView: (params) {
      final create = const bool.fromEnvironment('LUMI_TEXTURE_COMPOSITION')
          ? PlatformViewsService.initSurfaceAndroidView
          : PlatformViewsService.initExpensiveAndroidView;
      final controller = create(
        id: params.id,
        viewType: 'lumi-face',
        layoutDirection: TextDirection.ltr,
      );
      controller.addOnPlatformViewCreatedListener(params.onPlatformViewCreated);
      controller.create();
      return controller;
    },
  );
}

class _ThinkingDot extends StatefulWidget {
  const _ThinkingDot();
  @override
  State<_ThinkingDot> createState() => _ThinkingDotState();
}

class _ThinkingDotState extends State<_ThinkingDot>
    with SingleTickerProviderStateMixin {
  late final pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 750),
    lowerBound: .35,
  )..repeat(reverse: true);
  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FadeTransition(
    opacity: MediaQuery.disableAnimationsOf(context)
        ? const AlwaysStoppedAnimation(1)
        : pulse,
    child: const Icon(Icons.circle, size: 6, color: lavender),
  );
}

class _Settings extends StatefulWidget {
  const _Settings({required this.onChange});
  final Future<void> Function() onChange;
  @override
  State<_Settings> createState() => _SettingsState();
}

class _SettingsState extends State<_Settings> with WidgetsBindingObserver {
  Map values = {};
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) refresh();
  }

  Future<void> refresh() async {
    final v = (await appChannel.invokeMapMethod('state'))!;
    if (mounted) setState(() => values = v);
  }

  Future<void> change(String name, bool v) async {
    await appChannel.invokeMethod(name, v);
    await refresh();
    await widget.onChange();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Settings')),
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Auto-listen'),
            subtitle: Text('Microphone permission · ${values['mic'] ?? '…'}'),
            value: values['auto'] == true,
            onChanged: (v) => change('auto', v),
          ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Android permissions'),
            subtitle: Text('Device location · ${values['location'] ?? '…'}'),
            onTap: () => appChannel.invokeMethod<void>('appSettings'),
          ),
          IpPreference(
            enabled: values['ip'] == true,
            onChanged: (v) => change('ip', v),
          ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('About Lumina'),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (context) =>
                    Credits(about: true, onExit: () => Navigator.pop(context)),
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

class _History extends StatefulWidget {
  const _History({required this.onClear});
  final VoidCallback onClear;
  @override
  State<_History> createState() => _HistoryState();
}

class _HistoryState extends State<_History> {
  late Future<List?> rows = appChannel.invokeListMethod('history');
  Future<void> clear() async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Delete local conversation history?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (yes != true) return;
    await appChannel.invokeMethod<void>('clear');
    widget.onClear();
    if (mounted) setState(() => rows = appChannel.invokeListMethod('history'));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('History'),
      actions: [
        IconButton(
          tooltip: 'Delete history',
          onPressed: clear,
          icon: const Icon(Icons.delete_outline),
        ),
      ],
    ),
    body: SafeArea(
      child: FutureBuilder<List?>(
        future: rows,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return const Center(child: Text('Unable to load history.'));
          }
          if (!snapshot.hasData) return const SizedBox.shrink();
          final turns = snapshot.data!;
          if (turns.isEmpty) {
            return const Center(child: Text('No conversations yet.'));
          }
          return ListView.builder(
            padding: const EdgeInsets.all(20),
            itemCount: turns.length,
            itemBuilder: (context, i) => Padding(
              padding: const EdgeInsets.only(bottom: 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    turns[i]['user'],
                    style: const TextStyle(color: lavender),
                  ),
                  const SizedBox(height: 8),
                  SelectableText(turns[i]['assistant']),
                ],
              ),
            ),
          );
        },
      ),
    ),
  );
}
