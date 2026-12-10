import 'package:material_ui/material_ui.dart';

import '../strings.dart';

/// Full-screen Bangla message with one retry button (offline / certificate).
/// v1.27 part C: the offline screen may add a second button ("সংরক্ষিত সভা দেখুন").
/// Text only, no icons (CLAUDE.md UI rule).
class StatusScreen extends StatelessWidget {
  const StatusScreen({
    super.key,
    required this.title,
    required this.body,
    required this.onRetry,
    this.secondaryLabel,
    this.onSecondary,
  });

  /// [onSavedMeetings] null: no "সংরক্ষিত সভা দেখুন" (no offline copy on the phone).
  const StatusScreen.offline({super.key, required this.onRetry, VoidCallback? onSavedMeetings})
    : title = S.offlineTitle,
      body = S.offlineBody,
      secondaryLabel = onSavedMeetings == null ? null : S.savedMeetings,
      onSecondary = onSavedMeetings;

  const StatusScreen.certificate({super.key, required this.onRetry})
    : title = S.certTitle,
      body = S.certBody,
      secondaryLabel = null,
      onSecondary = null;

  final String title;
  final String body;
  final VoidCallback onRetry;
  final String? secondaryLabel;
  final VoidCallback? onSecondary;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ColoredBox(
      color: theme.colorScheme.surface,
      child: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  title,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.titleLarge,
                ),
                const SizedBox(height: 12),
                Text(
                  body,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyMedium,
                ),
                const SizedBox(height: 24),
                FilledButton(onPressed: onRetry, child: const Text(S.retry)),
                if (secondaryLabel != null && onSecondary != null) ...[
                  const SizedBox(height: 12),
                  OutlinedButton(onPressed: onSecondary, child: Text(secondaryLabel!)),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
