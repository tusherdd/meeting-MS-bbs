import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:pdfrx/pdfrx.dart';
import 'package:share_plus/share_plus.dart';

import '../bridge/page_file.dart';
import '../debug_log.dart';
import '../downloads/download_service.dart';
import '../downloads/download_snacks.dart';
import '../strings.dart';
import '../theme.dart';

/// A file to show: bytes already in the app (read from the page, or fetched
/// with the pinned client).
class ViewerFile {
  const ViewerFile({required this.bytes, required this.name, required this.mime});

  final Uint8List bytes;

  /// Safe file name (title, download and share name).
  final String name;
  final String mime;
}

/// In-app viewer for PDFs (pdfrx: page scroll + pinch zoom) and images.
/// Android WebView cannot show PDFs itself. The back arrow returns to the same
/// website page (the WebView stays underneath). Never a blank screen: loading,
/// the file, or "ফাইলটি দেখানো যায়নি" with a retry button.
class FileViewerScreen extends StatefulWidget {
  const FileViewerScreen({super.key, required this.title, required this.load});

  final String title;

  /// Gets the file; called again by "আবার চেষ্টা করুন".
  final Future<ViewerFile> Function() load;

  @override
  State<FileViewerScreen> createState() => _FileViewerScreenState();
}

class _FileViewerScreenState extends State<FileViewerScreen> {
  ViewerFile? _file;
  Object? _error;
  bool _busy = false;

  /// Changes on retry so the PDF widget opens the document again.
  int _attempt = 0;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    setState(() {
      _file = null;
      _error = null;
      _attempt++;
    });
    try {
      final file = await widget.load();
      if (mounted) setState(() => _file = file);
    } catch (error) {
      bbsLog('viewer: load failed: $error');
      if (mounted) setState(() => _error = error);
    }
  }

  void _failed(Object error) {
    bbsLog('viewer: cannot show ${_file?.name}: $error');
    // Called while building the PDF widget: change state after this frame.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _error == null) setState(() => _error = error);
    });
  }

  Future<void> _download() async {
    final file = _file;
    if (file == null || _busy) return;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      final saved = await DownloadService.instance.saveBytes(file.bytes, file.name, file.mime);
      DownloadSnacks.saved(messenger, saved);
    } catch (error) {
      bbsLog('viewer: download failed: $error');
      DownloadSnacks.failed(messenger);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _share() async {
    final file = _file;
    if (file == null) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await SharePlus.instance.share(
        ShareParams(
          files: [XFile.fromData(file.bytes, mimeType: file.mime, name: file.name)],
          fileNameOverrides: [file.name],
        ),
      );
    } catch (error) {
      bbsLog('viewer: share failed: $error');
      DownloadSnacks.show(messenger, S.shareFailed);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ready = _file != null && _error == null;
    return Scaffold(
      appBar: AppBar(
        title: Text(_file?.name ?? widget.title, overflow: TextOverflow.ellipsis),
        actions: [
          TextButton(onPressed: ready && !_busy ? _download : null, child: const Text(S.download)),
          TextButton(onPressed: ready ? _share : null, child: const Text(S.share)),
        ],
      ),
      body: _body(),
    );
  }

  Widget _body() {
    if (_error != null) return _ErrorView(onRetry: _load);
    final file = _file;
    if (file == null) {
      return const Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(color: AppTheme.primary),
            SizedBox(height: 16),
            Text(S.loadingFile),
          ],
        ),
      );
    }
    switch (viewKindFor(file.mime, file.name)) {
      case ViewKind.pdf:
        return PdfViewer.data(
          file.bytes,
          key: ValueKey(_attempt),
          sourceName: '${file.name}#$_attempt',
          params: PdfViewerParams(
            backgroundColor: Colors.grey.shade300,
            errorBannerBuilder: (context, error, stackTrace, documentRef) {
              _failed(error);
              return const SizedBox.shrink();
            },
          ),
        );
      case ViewKind.image:
        return InteractiveViewer(
          maxScale: 6,
          child: Center(
            child: Image.memory(
              file.bytes,
              key: ValueKey(_attempt),
              errorBuilder: (context, error, stackTrace) {
                _failed(error);
                return const SizedBox.shrink();
              },
            ),
          ),
        );
      case ViewKind.other:
        // Never opened for other types (they are saved instead); just in case.
        return _ErrorView(onRetry: _load);
    }
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              S.viewFailed,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 16),
            FilledButton(onPressed: onRetry, child: const Text(S.retry)),
          ],
        ),
      ),
    );
  }
}
