/** Browser build: show the invoice in a new tab. */
export async function shareInvoice({ html }: { number: string; html: string }) {
  window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank');
}
