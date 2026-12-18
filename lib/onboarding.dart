import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'halo.dart';
import 'startup.dart';

class Credits extends StatefulWidget {
  const Credits({super.key, required this.onExit, this.about = false});
  final VoidCallback onExit;
  final bool about;
  @override
  State<Credits> createState() => _CreditsState();
}

class _CreditsState extends State<Credits> with SingleTickerProviderStateMixin {
  late final animation = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2800),
  );
  Animation<double> _interval(int start, int end) =>
      animation.drive(CurveTween(curve: Interval(start / 2800, end / 2800)));
  late final logo = _interval(0, 400);
  late final wordmark = _interval(400, 800);
  late final signature = _interval(800, 2000);
  late final underline = _interval(2000, 2400);
  late final actions = _interval(2400, 2800);

  Future<void> _play() async {
    try {
      await animation.forward().orCancel;
      if (mounted) {
        setState(() {}); // Enable actions once their reveal finishes.
      }
    } on TickerCanceled {
      // Navigating away or switching to reduced motion stops the ticker.
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      animation.value = 1;
    } else if (animation.isDismissed) {
      unawaited(_play());
    }
  }

  @override
  void dispose() {
    animation.dispose();
    super.dispose();
  }

  Future<void> _github() async {
    try {
      await appChannel.invokeMethod<void>('github');
    } on PlatformException {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No browser available to open GitHub.')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) => _FlowPage(
    sections: (context, gap, markSize) => [
      Column(
        children: [
          FadeTransition(
            opacity: logo,
            child: Halo(size: markSize),
          ),
          FadeTransition(
            opacity: wordmark,
            child: Column(
              children: [
                const Text(
                  'LUMINA',
                  style: TextStyle(letterSpacing: 7, fontSize: 24),
                ),
                SizedBox(height: gap / 2),
                const Text(
                  'Built with curiosity. Designed with care.',
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          ),
        ],
      ),
      Column(
        children: [
          const Text('Created by'),
          ClipRect(
            clipper: _Reveal(signature),
            child: const Text(
              'Aditya Saiyam',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontFamily: 'cursive',
                fontStyle: FontStyle.italic,
                fontSize: 38,
              ),
            ),
          ),
          ClipRect(
            clipper: _Reveal(underline, centered: true),
            child: const SizedBox(
              width: 130,
              height: 2,
              child: ColoredBox(color: lavender),
            ),
          ),
        ],
      ),
      IgnorePointer(
        ignoring: !animation.isCompleted,
        child: FadeTransition(
          opacity: actions,
          child: Column(
            children: [
              Wrap(
                alignment: WrapAlignment.center,
                children: [
                  TextButton(onPressed: _github, child: const Text('GitHub')),
                  const TextButton(onPressed: null, child: Text('Website')),
                ],
              ),
              const Text(
                'Website under development',
                textAlign: TextAlign.center,
              ),
              SizedBox(height: gap),
              const Text(
                'An independent project by Aditya Saiyam.',
                textAlign: TextAlign.center,
              ),
              SizedBox(height: gap),
              _PrimaryAction(
                label: widget.about ? 'Back to settings' : 'Meet Lumi',
                onPressed: widget.onExit,
              ),
            ],
          ),
        ),
      ),
    ],
  );
}

/// Distribute spare height between groups. The minimum gaps become the
/// scroll layout when text or system insets use up the available height.
class _FlowPage extends StatelessWidget {
  const _FlowPage({super.key, required this.sections, this.compact = false});
  final bool compact;
  final List<Widget> Function(BuildContext context, double gap, double markSize)
  sections;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.black,
    body: SafeArea(
      child: LayoutBuilder(
        builder: (context, box) {
          final side = (box.maxWidth * .065).clamp(16.0, 40.0);
          final edge = (box.maxHeight * .035).clamp(10.0, 32.0);
          final gap = (box.maxHeight * .024).clamp(10.0, 22.0);
          final markSize = (box.biggest.shortestSide * .30).clamp(80.0, 144.0);
          return SingleChildScrollView(
            primary: false,
            child: Center(
              child: Padding(
                padding: EdgeInsets.symmetric(horizontal: side, vertical: edge),
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxWidth: 480,
                    minHeight: (box.maxHeight - 2 * edge).clamp(
                      0.0,
                      double.infinity,
                    ),
                  ),
                  child: Column(
                    mainAxisAlignment: compact
                        ? MainAxisAlignment.center
                        : MainAxisAlignment.spaceBetween,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: gap,
                    children: sections(context, gap, markSize),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    ),
  );
}

class _PrimaryAction extends StatelessWidget {
  const _PrimaryAction({required this.label, required this.onPressed});
  final String label;
  final VoidCallback onPressed;
  @override
  Widget build(BuildContext context) => SizedBox(
    width: double.infinity,
    child: FilledButton(
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 48),
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
      ),
      onPressed: onPressed,
      child: Text(label, textAlign: TextAlign.center),
    ),
  );
}

class _Reveal extends CustomClipper<Rect> {
  _Reveal(this.progress, {this.centered = false}) : super(reclip: progress);
  final Animation<double> progress;
  final bool centered;
  @override
  Rect getClip(Size size) {
    final width = size.width * progress.value;
    return Rect.fromLTWH(
      centered ? (size.width - width) / 2 : 0,
      0,
      width,
      size.height,
    );
  }

  @override
  bool shouldReclip(_Reveal old) =>
      old.progress != progress || old.centered != centered;
}

class Onboarding extends StatelessWidget {
  const Onboarding({
    super.key,
    required this.page,
    required this.settings,
    required this.go,
    required this.request,
    required this.setIp,
    required this.complete,
  });
  final int page;
  final Map settings;
  final ValueChanged<int> go;
  final Future<void> Function(String) request;
  final ValueChanged<bool> setIp;
  final VoidCallback complete;
  @override
  Widget build(BuildContext context) {
    if (page == 5) {
      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (popped, _) {
          if (!popped) go(4);
        },
        child: Credits(onExit: complete),
      );
    }
    const titles = [
      'Meet Lumina.',
      "Let’s talk.",
      'Know your surroundings.',
      'Your space. Your control.',
      'Ready when you are.',
    ];
    const descriptions = [
      'A little more human. A little more personal.',
      'Lumi detects when you speak and turns speech into text. You can mute the microphone anytime.',
      'Choose precise or approximate location, or skip this step. Lumi checks your location at startup. Android can look up the place name. Lumi shares the result with its server and AI provider for local context in replies.',
      'When you speak, Lumi sends audio and recent conversation context to its server. Speech recognition, AI replies and speech synthesis may involve AI services, including Groq. Completed conversations are saved on this device. You can delete them in History. Deleting local history does not erase data already sent to services.',
      'Your current Android permissions',
    ];
    final permission = page == 1 ? 'mic' : 'location';
    final status = settings[permission];
    return PopScope(
      canPop: page == 0,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && page > 0) go(page - 1);
      },
      child: _FlowPage(
        key: ValueKey(page),
        compact: true,
        sections: (context, gap, markSize) => [
          Row(
            children: [
              if (page > 0) BackButton(onPressed: () => go(page - 1)),
              const Spacer(),
              Semantics(
                label: 'Step ${page + 1} of 6',
                child: ExcludeSemantics(
                  child: Text(
                    '${page + 1} / 6',
                    style: Theme.of(context).textTheme.labelMedium
                        ?.copyWith(color: lavender, letterSpacing: 1.4),
                  ),
                ),
              ),
            ],
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (page == 0)
                Halo(size: markSize)
              else
                Icon(
                  [
                    Icons.mic_none,
                    Icons.location_on_outlined,
                    Icons.lock_outline,
                    Icons.check_circle_outline,
                  ][page - 1],
                  color: lavender,
                  size: 24,
                ),
              SizedBox(height: gap),
              Text(
                titles[page],
                style: Theme.of(context).textTheme.headlineMedium,
              ),
              SizedBox(height: gap * .75),
              Text(
                descriptions[page],
                style: const TextStyle(fontSize: 17, height: 1.55),
              ),
              if (page == 2) ...[
                SizedBox(height: gap),
                IpPreference(enabled: settings['ip'] == true, onChanged: setIp),
              ],
              if (page == 4) ...[
                SizedBox(height: gap),
                Text('Microphone · ${settings['mic']}'),
                SizedBox(height: gap / 2),
                Text('Device location · ${settings['location']}'),
              ],
            ],
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if ((page == 1 || page == 2) &&
                  !const {
                    'Granted',
                    'Approximate',
                    'Precise',
                  }.contains(status)) ...[
                _PrimaryAction(
                  label: status == 'Blocked'
                      ? 'Open Android settings'
                      : page == 1
                      ? 'Enable microphone'
                      : 'Allow location',
                  onPressed: () => request(permission),
                ),
                TextButton(
                  onPressed: () => go(page + 1),
                  child: Text(
                    page == 1 ? 'Continue without voice' : 'Maybe later',
                    textAlign: TextAlign.center,
                  ),
                ),
              ] else
                _PrimaryAction(
                  label: page == 0 ? 'Get started' : 'Continue',
                  onPressed: () => go(page + 1),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class IpPreference extends StatelessWidget {
  const IpPreference({
    super.key,
    required this.enabled,
    required this.onChanged,
  });
  final bool enabled;
  final ValueChanged<bool> onChanged;
  @override
  Widget build(BuildContext context) => SwitchListTile(
    contentPadding: EdgeInsets.zero,
    title: const Text('Allow IP location'),
    subtitle: const Text(
      'If device location is unavailable, let ipwho.is estimate your area from your public IP for AI replies.',
    ),
    value: enabled,
    onChanged: onChanged,
  );
}
