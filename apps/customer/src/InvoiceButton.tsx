import { Receipt } from 'lucide-react-native';
import { api, Btn, useBusy } from './kit';
import { shareInvoice } from './invoicePdf';

/** Opens the invoice as a PDF to view, save or send. */
export default function InvoiceButton({ invoice }: { invoice: { id: number; number: string } }) {
  const { busy, run } = useBusy();
  return (
    <Btn
      small
      kind="ghost"
      icon={Receipt}
      busy={busy}
      title={`Invoice ${invoice.number}`}
      style={{ alignSelf: 'flex-start', marginTop: 10 }}
      onPress={() => run(async () => shareInvoice(await api.get(`/invoices/${invoice.id}`)))}
    />
  );
}
