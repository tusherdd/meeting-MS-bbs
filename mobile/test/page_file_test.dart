import 'dart:convert';

import 'package:bbs_meeting/bridge/page_file.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const max = 1024;
  String dataUrl(List<int> bytes, [String type = 'application/pdf']) =>
      'data:$type;base64,${base64Encode(bytes)}';

  group('PageFile.tryParse', () {
    test('save payload from <a download>', () {
      final file = PageFile.tryParse({
        'ok': true,
        'action': 'save',
        'name': ' notice.pdf ',
        'mime': 'application/pdf',
        'dataUrl': dataUrl([1, 2, 3]),
      }, maxBytes: max)!;
      expect(file.bytes, [1, 2, 3]);
      expect(file.name, 'notice.pdf');
      expect(file.mime, 'application/pdf');
      expect(file.action, PageFileAction.save);
    });

    test('view payload from window.open; unknown action → save', () {
      Map<String, Object?> p(String action) =>
          {'ok': true, 'action': action, 'name': '', 'mime': '', 'dataUrl': dataUrl([9])};
      expect(PageFile.tryParse(p('view'), maxBytes: max)!.action, PageFileAction.view);
      expect(PageFile.tryParse(p('other'), maxBytes: max)!.action, PageFileAction.save);
    });

    test('mime from the data URL when the Blob type is empty', () {
      final file = PageFile.tryParse(
        {'ok': true, 'mime': '', 'dataUrl': dataUrl([1], 'image/png')},
        maxBytes: max,
      )!;
      expect(file.mime, 'image/png');
      // The data URL default "text/plain" is not a real type.
      final plain = PageFile.tryParse(
        {'ok': true, 'mime': '', 'dataUrl': 'data:,abc'},
        maxBytes: max,
      )!;
      expect(plain.mime, '');
      expect(plain.bytes, utf8.encode('abc'));
    });

    test('declared mime wins and is made bare', () {
      final file = PageFile.tryParse(
        {'ok': true, 'mime': 'Application/PDF; x=1', 'dataUrl': dataUrl([1], 'text/plain')},
        maxBytes: max,
      )!;
      expect(file.mime, 'application/pdf');
    });

    test('refused: failure, wrong shape, not a data URL, broken, empty, too large', () {
      expect(PageFile.tryParse({'ok': false, 'error': 'x'}, maxBytes: max), isNull);
      expect(PageFile.tryParse(null, maxBytes: max), isNull);
      expect(PageFile.tryParse([1], maxBytes: max), isNull);
      expect(PageFile.tryParse({'ok': true, 'dataUrl': 'blob:https://a/b'}, maxBytes: max), isNull);
      expect(PageFile.tryParse({'ok': true, 'dataUrl': 'data:application/pdf;base64,%%%'}, maxBytes: max), isNull);
      expect(PageFile.tryParse({'ok': true, 'dataUrl': 'data:application/pdf;base64,'}, maxBytes: max), isNull);
      expect(PageFile.tryParse({'ok': true, 'dataUrl': dataUrl(List.filled(max + 1, 7))}, maxBytes: max), isNull);
      expect(
        PageFile.tryParse({'ok': true, 'dataUrl': 'data:;base64,${'A' * (max * 2)}'}, maxBytes: max),
        isNull,
      );
    });
  });

  group('callerHandlesFailure (website falls back → no error snackbar)', () {
    test('only with fallback: true from the website helper', () {
      expect(callerHandlesFailure({'ok': true, 'action': 'view', 'fallback': true}), isTrue);
      // A refused payload (no file) still counts: the website opens its panel.
      expect(callerHandlesFailure({'ok': true, 'fallback': true, 'dataUrl': 'data:,'}), isTrue);
      expect(callerHandlesFailure({'ok': true, 'action': 'view'}), isFalse); // hook: window.open
      expect(callerHandlesFailure({'ok': false}), isFalse); // hook: read failed
      expect(callerHandlesFailure({'fallback': 'true'}), isFalse);
      expect(callerHandlesFailure(null), isFalse);
    });

    test('PageFile keeps the flag', () {
      final data = 'data:application/pdf;base64,${base64Encode([1])}';
      expect(
        PageFile.tryParse({'ok': true, 'action': 'view', 'fallback': true, 'dataUrl': data}, maxBytes: max)!
            .fallback,
        isTrue,
      );
      expect(PageFile.tryParse({'ok': true, 'dataUrl': data}, maxBytes: max)!.fallback, isFalse);
    });
  });

  group('viewKindFor', () {
    test('PDF and images are shown, the rest is saved', () {
      expect(viewKindFor('application/pdf', 'a'), ViewKind.pdf);
      expect(viewKindFor('image/jpeg', 'a'), ViewKind.image);
      expect(viewKindFor('image/png; q=1', 'a'), ViewKind.image);
      expect(
        viewKindFor('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx'),
        ViewKind.other,
      );
      expect(viewKindFor('image/svg+xml', 'a.svg'), ViewKind.other);
    });

    test('no or generic type: decided by the file name', () {
      expect(viewKindFor('', 'report.PDF'), ViewKind.pdf);
      expect(viewKindFor('application/octet-stream', 'photo.jpeg'), ViewKind.image);
      expect(viewKindFor('', 'notes.txt'), ViewKind.other);
    });
  });
}
