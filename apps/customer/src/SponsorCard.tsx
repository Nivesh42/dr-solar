import { Linking } from 'react-native';
import { Globe, MessageCircle, Phone } from 'lucide-react-native';
import { Btn, C, Card, Row, T } from './kit';

export type Sponsor = { name: string; text: string; phone: string | null; url: string | null } | null | undefined;

/** Fixed promotional space between payment and rating. Always marked "Sponsored" (store rules and honesty). */
export default function SponsorCard({ sponsor }: { sponsor: Sponsor }) {
  if (!sponsor) return null;
  const digits = (sponsor.phone || '').replace(/\D/g, '');
  const wa = digits.length === 10 ? `91${digits}` : digits;
  return (
    <Card style={{ backgroundColor: C.subtle }}>
      <T.label style={{ marginBottom: 6 }}>Sponsored</T.label>
      <T.p style={{ fontWeight: '700', fontSize: 17 }}>{sponsor.name}</T.p>
      {sponsor.text ? <T.muted style={{ marginTop: 4 }}>{sponsor.text}</T.muted> : null}
      {(sponsor.phone || sponsor.url) && (
        <Row style={{ marginTop: 12, flexWrap: 'wrap' }}>
          {sponsor.phone && <Btn small icon={Phone} title="Call" onPress={() => Linking.openURL(`tel:${sponsor.phone}`)} />}
          {sponsor.phone && <Btn small kind="ghost" icon={MessageCircle} title="WhatsApp" onPress={() => Linking.openURL(`https://wa.me/${wa}`)} />}
          {sponsor.url && <Btn small kind="ghost" icon={Globe} title="Website" onPress={() => Linking.openURL(sponsor.url!)} />}
        </Row>
      )}
    </Card>
  );
}
