import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:test_v1/main.dart';
import 'package:test_v1/onboarding.dart';
import 'package:test_v1/startup.dart';
import 'package:test_v1/voice_client.dart';

void main() {
  testWidgets('Credits finish the reveal before enabling the exit', (
    tester,
  ) async {
    var exits = 0;
    await tester.pumpWidget(MaterialApp(home: Credits(onExit: () => exits++)));
    final exit = find.text('Meet Lumi');
    await tester.ensureVisible(exit);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 2600));
    final gate = find.ancestor(of: exit, matching: find.byType(IgnorePointer));
    bool gated() =>
        tester.widgetList<IgnorePointer>(gate).any((widget) => widget.ignoring);
    expect(gated(), isTrue);
    await tester.pumpAndSettle();
    await tester.pump();
    expect(gated(), isFalse);
    await tester.tap(exit);
    expect(exits, 1);
  });

  testWidgets('Onboarding actions fit the safe area or scroll into reach', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    for (final (size, scale) in [
      (const Size(390, 844), 1.0),
      (const Size(320, 480), 2.0),
      (const Size(760, 360), 1.5),
      (const Size(800, 1280), 1.0),
    ]) {
      tester.view.physicalSize = size;
      const insets = EdgeInsets.fromLTRB(14, 36, 18, 28);
      for (var page = 0; page < 6; page++) {
        int? next;
        await tester.pumpWidget(
          MaterialApp(
            home: MediaQuery(
              data: MediaQueryData(
                size: size,
                padding: insets,
                viewPadding: insets,
                textScaler: TextScaler.linear(scale),
                disableAnimations: true,
              ),
              child: Onboarding(
                page: page,
                settings: const {'mic': 'Off', 'location': 'Off', 'ip': false},
                go: (v) => next = v,
                request: (_) async {},
                setIp: (_) {},
                complete: () => next = 6,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        final action = find.text(
          [
            'Get started',
            'Continue without voice',
            'Maybe later',
            'Continue',
            'Continue',
            'Meet Lumi',
          ][page],
        );
        final scroll = tester
            .state<ScrollableState>(find.byType(Scrollable).first)
            .position;
        if (size.width == 320 && page == 2) {
          expect(scroll.maxScrollExtent, greaterThan(0));
        }
        if (scale == 1 && page == 0) {
          expect(scroll.maxScrollExtent, 0);
          expect(
            tester.getRect(find.byType(FilledButton)).top -
                tester
                    .getRect(
                      find.text('A little more human. A little more personal.'),
                    )
                    .bottom,
            inInclusiveRange(10, 24),
          );
        }
        await tester.ensureVisible(action);
        await tester.pumpAndSettle();
        final bounds = tester.getRect(action);
        expect(bounds.left, greaterThanOrEqualTo(insets.left));
        expect(bounds.right, lessThanOrEqualTo(size.width - insets.right));
        expect(bounds.top, greaterThanOrEqualTo(insets.top));
        expect(bounds.bottom, lessThanOrEqualTo(size.height - insets.bottom));
        await tester.tap(action);
        expect(next, page + 1);
        expect(tester.takeException(), isNull);
      }
    }
  });

  testWidgets(
    'Optional permissions can be skipped before startup, with capture off',
    (tester) async {
      final messenger = tester.binding.defaultBinaryMessenger;
      final methods = <String>[];
      final prefs = <String, dynamic>{
        'page': 0,
        'completed': false,
        'mic': 'Off',
        'location': 'Off',
        'auto': true,
        'ip': false,
      };
      messenger.setMockMethodCallHandler(appChannel, (call) async {
        methods.add(call.method);
        switch (call.method) {
          case 'state':
            return prefs;
          case 'page':
            prefs['page'] = call.arguments;
          case 'complete':
            prefs['completed'] = true;
          case 'online':
            return false;
        }
        return null;
      });
      messenger.setMockMethodCallHandler(VoiceClient.channel, (call) async {
        methods.add(call.method);
        if (call.method == 'setup') {
          return {
            'url': 'ws://localhost/ws',
            'emotions': ['Calm'],
            'available': false,
          };
        }
        return null;
      });
      addTearDown(() {
        messenger.setMockMethodCallHandler(appChannel, null);
        messenger.setMockMethodCallHandler(VoiceClient.channel, null);
      });
      await tester.pumpWidget(const MaterialApp(home: LumiApp()));
      await tester.pumpAndSettle();
      for (final label in [
        'Get started',
        'Continue without voice',
        'Maybe later',
        'Continue',
        'Continue',
      ]) {
        await tester.ensureVisible(find.text(label));
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
      }
      expect(prefs['page'], 5);
      expect(find.text('Website under development'), findsOneWidget);
      expect(find.text('Meet Lumi'), findsOneWidget);
      expect(methods, isNot(contains('capture')));
      expect(methods, isNot(contains('permission')));
      expect(prefs['completed'], false);
    },
  );

  testWidgets('Offline startup offers retry and keeps voice inactive', (
    tester,
  ) async {
    int probes = 0;
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(appChannel, (MethodCall call) async {
      if (call.method == 'online') {
        probes++;
        return false;
      }
      return null;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(appChannel, null));
    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(disableAnimations: true),
          child: Startup(
            server: 'ws://localhost/ws',
            onReady: () => fail('Started offline'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('No internet connection.'), findsOneWidget);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(probes, 2);
  });
}
