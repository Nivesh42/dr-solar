import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';

/** Makes the PDF on the phone, so the server does no extra work. */
export async function shareInvoice({ number, html }: { number: string; html: string }) {
  const { uri } = await Print.printToFileAsync({ html });
  const named = new File(Paths.cache, `Invoice-${number.replace(/[^\w-]+/g, '-')}.pdf`);
  if (named.exists) named.delete();
  await new File(uri).move(named);
  await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: '.pdf', dialogTitle: `Invoice ${number}` });
}
