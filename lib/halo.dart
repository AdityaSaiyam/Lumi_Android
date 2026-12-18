import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

const ivory = Color(0xfff2f1ed);
const lavender = Color(0xffb3a3d8);
const mint = Color(0xff93d4c6);
const interrupted = Color(0xffc48686);

/// Centerline of halo-mark.svg. Its 80-unit round stroke produces the
/// original outer radius of 112 and inner radius of 32.
class Halo extends StatelessWidget {
  const Halo({
    super.key,
    this.size = 128,
    this.draw = 1,
    this.dotY = 0,
    this.dotX = 0,
    this.dotScale = 1,
    this.dotColor = lavender,
    this.tilt = 0,
    this.ink = 1,
  });
  final double size, draw, dotY, dotX, dotScale, tilt, ink;
  final Color dotColor;

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Lumina Halo',
    image: true,
    child: CustomPaint(size: Size.square(size), painter: _Mark(this)),
  );
}

class _Mark extends CustomPainter {
  _Mark(this.mark);
  final Halo mark;

  static final path = Path()
    ..moveTo(176, 128)
    ..lineTo(176, 264)
    ..arcToPoint(
      const Offset(248, 336),
      radius: const Radius.circular(72),
      clockwise: false,
    )
    ..lineTo(384, 336);
  static final metric = path.computeMetrics().first;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 512);
    canvas.translate(-24, 24); // translate(256 256) translate(-280 -232)
    canvas.save();
    canvas.translate(280, 232);
    canvas.rotate(mark.tilt * math.pi / 180);
    canvas.translate(-280, -232);
    if (mark.draw > 0) {
      canvas.drawPath(
        mark.draw == 1
            ? path
            : metric.extractPath(0, metric.length * mark.draw),
        Paint()
          ..color = ivory.withValues(alpha: mark.ink)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 80
          ..strokeCap = StrokeCap.round,
      );
    }
    canvas.restore();
    canvas.drawCircle(
      Offset(320 + mark.dotX, 192 + mark.dotY),
      40 * mark.dotScale,
      Paint()..color = mark.dotColor,
    );
  }

  @override
  bool shouldRepaint(_Mark oldDelegate) =>
      oldDelegate.mark.draw != mark.draw ||
      oldDelegate.mark.dotX != mark.dotX ||
      oldDelegate.mark.dotY != mark.dotY ||
      oldDelegate.mark.dotScale != mark.dotScale ||
      oldDelegate.mark.dotColor != mark.dotColor ||
      oldDelegate.mark.tilt != mark.tilt ||
      oldDelegate.mark.ink != mark.ink;
}
