/** A QR code for an invite link, so a student can scan it from the teacher's phone in person. */
import qrcode from 'qrcode-generator';
import { useMemo } from 'preact/hooks';

export function QRCode({ text, size = 220 }: { text: string; size?: number }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [text]);
  return <div class="qr" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
