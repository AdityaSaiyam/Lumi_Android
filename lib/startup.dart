import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'halo.dart';

const appChannel = MethodChannel('lumi/app');

enum _Phase { awakening, interrupted, recovery, emergence }

class Startup extends StatefulWidget {
  const Startup({super.key, required this.server, required this.onReady});
  final String server;
  final VoidCallback onReady;
  @override
  State<Startup> createState() => _StartupState();
}

class _StartupState extends State<Startup> with SingleTickerProviderStateMixin {
  late final AnimationController time = AnimationController.unbounded(
    vsync: this,
  );
  _Phase phase = _Phase.awakening;
  bool reduced = false, started = false, recovered = false;
  String error = '';
  HttpClient? http;
  double frozenScale = 1;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    reduced = MediaQuery.disableAnimationsOf(context);
    if (!started) {
      started = true;
      unawaited(_attempt());
    }
  }

  Future<void> _animate(int ms) async {
    time.value = 0;
    if (reduced) {
      time.value = ms.toDouble();
      return;
    }
    await time
        .animateTo(
          ms.toDouble(),
          duration: Duration(milliseconds: ms),
          curve: Curves.linear,
        )
        .orCancel;
  }

  Future<String?> _probe() async {
    try {
      if (await appChannel.invokeMethod<bool>('online') != true) {
        return 'No internet connection.';
      }
      final uri = Uri.parse(widget.server);
      final client = http = HttpClient()
        ..connectionTimeout = const Duration(seconds: 8);
      final endpoint = uri.replace(
        scheme: ['https', 'wss'].contains(uri.scheme) ? 'https' : 'http',
        path: '/ping',
      );
      final request = await client.getUrl(endpoint);
      final response = await request.close();
      if (response.statusCode != 200) return 'Server unavailable.';
      final body = jsonDecode(await utf8.decoder.bind(response).join());
      if (body is! Map || body['status'] != 'ok') return 'Server unavailable.';
      return null;
    } on TimeoutException {
      return 'Connection timed out.';
    } on IOException {
      return 'Server unavailable.';
    } on FormatException {
      return 'Server unavailable.';
    } catch (_) {
      return 'Internal startup error.';
    } finally {
      http?.close(force: true);
    }
  }

  Future<void> _attempt() async {
    try {
      if (phase == _Phase.interrupted) {
        setState(() => phase = _Phase.recovery);
        await appChannel.invokeMethod<void>('covered', false);
        if (error.startsWith('Internal')) {
          await appChannel.invokeMethod<void>('reloadFace');
        }
        await _animate(850);
        if (!mounted) return;
        recovered = true;
        setState(() => phase = _Phase.awakening);
      }
      final server = _probe().timeout(
        const Duration(seconds: 18),
        onTimeout: () {
          http?.close(force: true);
          return 'Connection timed out.';
        },
      );
      await _animate(recovered ? 0 : 1900);
      if (!mounted) return;
      if (!reduced) {
        time.repeat(
          min: 1900,
          max: 3700,
          period: const Duration(milliseconds: 1800),
        );
      }
      var problem = await server;
      if (!mounted) return;
      if (problem == null) {
        final ready = await appChannel
            .invokeMethod<bool>('faceReady')
            .timeout(const Duration(seconds: 18), onTimeout: () => false);
        if (ready != true) problem = 'Internal error loading Lumi’s face.';
      }
      if (!mounted) return;
      frozenScale = _breath(time.value);
      time.stop();
      if (problem != null) {
        await appChannel.invokeMethod<void>('covered', true);
        if (!mounted) return;
        setState(() {
          error = problem!;
          phase = _Phase.interrupted;
        });
        await _animate(1650);
      } else {
        setState(() => phase = _Phase.emergence);
        if (!reduced) await appChannel.invokeMethod<void>('emerge');
        await _animate(2650);
        if (mounted) widget.onReady();
      }
    } on TickerCanceled {
      return;
    }
  }

  double _breath(double t) =>
      t < 1900 ? 1 : 1 - .11 * (1 - math.cos((t - 1900) * math.pi / 900));
  @override
  void dispose() {
    http?.close(force: true);
    time.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: time,
    builder: (context, _) {
      final t = time.value;
      double part(double start, double length) =>
          ((t - start) / length).clamp(0, 1).toDouble();
      double draw = 1,
          dy = 0,
          dx = 0,
          dot = 1,
          tilt = 0,
          ink = 1,
          word = 1,
          load = 0,
          exit = 0,
          bg = 1,
          msg = 0;
      Color color = lavender;
      switch (phase) {
        case _Phase.awakening:
          if (!recovered) {
            draw = Curves.easeInOut.transform(part(0, 1050));
            final arrive = Curves.easeOutBack.transform(part(450, 1100));
            dy = -95 * (1 - arrive);
            dot = arrive.clamp(0, 1);
            word = part(850, 800);
          }
          dot *= _breath(t);
          load = recovered ? 1 : part(1300, 600);
        case _Phase.interrupted:
          final p = part(0, 1300);
          final settle = Curves.bounceOut.transform(part(260, 1040));
          dy = p < .2
              ? -28 * math.sin(p / .2 * math.pi / 2)
              : -28 + 140 * settle;
          dx = 9.6 * p;
          dot = frozenScale + (1 - frozenScale) * p;
          tilt = -math.sin(p * 2 * math.pi) * (1 - p) * 4.2;
          ink = 1 - .28 * p;
          word = 1 - .35 * p;
          color = Color.lerp(lavender, interrupted, p)!;
          msg = part(1000, 650);
        case _Phase.recovery:
          final p = Curves.easeInOut.transform(part(0, 850));
          dy = 112 * (1 - p);
          dx = 9.6 * (1 - p);
          ink = .72 + .28 * p;
          word = .65 + .35 * p;
          color = Color.lerp(interrupted, lavender, p)!;
          load = p;
        case _Phase.emergence:
          dot = 1 + .14 * math.sin(math.pi * part(0, 650));
          exit = part(650, 1100);
          bg = 1 - part(650, 1600);
      }
      return Material(
        type: MaterialType.transparency,
        child: ColoredBox(
          color: Colors.black.withValues(alpha: bg),
          child: SafeArea(
            child: Center(
              child: SingleChildScrollView(
                child: Opacity(
                  opacity: 1 - exit,
                  child: ImageFiltered(
                    enabled: exit > 0 && exit < 1,
                    imageFilter: ImageFilter.blur(
                      sigmaX: 14 * exit,
                      sigmaY: 14 * exit,
                    ),
                    child: Transform.scale(
                      scale: 1 + .2 * exit,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Halo(
                            size: 160,
                            draw: draw,
                            dotY: dy,
                            dotX: dx,
                            dotScale: dot,
                            tilt: tilt,
                            ink: ink,
                            dotColor: color,
                          ),
                          Opacity(
                            opacity: word,
                            child: const Text(
                              'LUMINA',
                              style: TextStyle(letterSpacing: 7),
                            ),
                          ),
                          SizedBox(
                            height: 120,
                            child: Center(
                              child: phase == _Phase.interrupted
                                  ? Opacity(
                                      opacity: msg,
                                      child: Column(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Text(error),
                                          TextButton(
                                            onPressed: t >= 1650
                                                ? _attempt
                                                : null,
                                            child: const Text('Retry'),
                                          ),
                                        ],
                                      ),
                                    )
                                  : Opacity(
                                      opacity: load,
                                      child: reduced
                                          ? const Text('Loading')
                                          : const SizedBox.square(
                                              dimension: 16,
                                              child: CircularProgressIndicator(
                                                strokeWidth: 1.5,
                                              ),
                                            ),
                                    ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    },
  );
}
