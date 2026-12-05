import 'package:material_ui/material_ui.dart';

import '../strings.dart';

/// Full-screen Bangla message with one retry button (offline / certificate).
/// Text only, no icons (CLAUDE.md UI rule).
class StatusScreen extends StatelessWidget {
  const StatusScreen({
    super.key,
    required this.title,
    required this.body,
    required this.onRetry,
  });

  const StatusScreen.offline({super.key, required this.onRetry})
    : title = S.offlineTitle,
      body = S.offlineBody;

  const StatusScreen.certificate({super.key, required this.onRetry})
    : title = S.certTitle,
      body = S.certBody;

  final String title;
  final String body;
  final VoidCallback onRetry;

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
              ],
            ),
          ),
        ),
      ),
    );
  }
}
