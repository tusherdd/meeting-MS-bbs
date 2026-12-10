import 'package:material_ui/material_ui.dart';

/// Colours from the website's theme tokens (frontend/app/globals.css, v1.8).
class AppTheme {
  AppTheme._();

  static const Color primary = Color(0xFF016B4F);
  static const Color text = Color(0xFF1F2937);
  static const Color mutedText = Color(0xFF4B5563);
  static const Color danger = Color(0xFFE8323F);
  /// v1.27: the website's --color-info-tint (the offline banner).
  static const Color infoTint = Color(0xFFEFF6FF);

  static ThemeData get light {
    final scheme = ColorScheme.fromSeed(
      seedColor: primary,
      primary: primary,
      error: danger,
      surface: Colors.white,
      onSurface: text,
      onSurfaceVariant: mutedText,
    );
    return ThemeData(colorScheme: scheme, scaffoldBackgroundColor: Colors.white);
  }
}
