import { useLoad, Screen, Card, T } from '../kit';

export default function Notifications() {
  const { data, refresh, refreshing } = useLoad<any[]>('/notifications', 10000);
  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {data && !data.length && <T.muted>No notifications yet.</T.muted>}
      {data?.map((n) => (
        <Card key={n.id}>
          <T.h2 style={{ marginBottom: 2 }}>{n.title}</T.h2>
          <T.p>{n.body}</T.p>
          <T.muted style={{ marginTop: 4 }}>{new Date(n.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</T.muted>
        </Card>
      ))}
    </Screen>
  );
}
