import { NavigationContainer, DefaultTheme, DarkTheme, useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { CalendarDays, CircleCheck, MapPin, UserRound } from 'lucide-react-native';
import { AuthProvider, useAuth, Loading, C, tabIcon, ThemeProvider, useTheme } from './src/kit';
import SyncBar from './src/SyncBar';
import { usePushTaps } from './src/push';
import Login from './src/screens/Login';
import Jobs from './src/screens/Jobs';
import JobDetail from './src/screens/JobDetail';
import Earnings from './src/screens/Earnings';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();


function MainTabs() {
  const nav = useNavigation<any>();
  usePushTaps((id) => nav.navigate('JobDetail', { id }));
  return (
    <Tabs.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: C.heroBg },
        headerTintColor: C.heroText,
        headerTitleStyle: { fontWeight: '600' },
        headerShadowVisible: false,
        tabBarActiveTintColor: C.ink,
        tabBarInactiveTintColor: C.faint,
        tabBarLabelStyle: { fontSize: 11.5, fontWeight: '500' },
        tabBarStyle: { borderTopColor: C.line, backgroundColor: C.card },
      }}
    >
      <Tabs.Screen name="Today" component={Jobs} initialParams={{ scope: 'today' }} options={{ tabBarIcon: tabIcon(MapPin), title: "Today's jobs" }} />
      <Tabs.Screen name="Upcoming" component={Jobs} initialParams={{ scope: 'upcoming' }} options={{ tabBarIcon: tabIcon(CalendarDays) }} />
      <Tabs.Screen name="Done" component={Jobs} initialParams={{ scope: 'done' }} options={{ tabBarIcon: tabIcon(CircleCheck), title: 'Completed' }} />
      <Tabs.Screen name="Earnings" component={Earnings} options={{ tabBarIcon: tabIcon(UserRound), title: 'Me' }} />
    </Tabs.Navigator>
  );
}

function Root() {
  const { ready, token } = useAuth();
  if (!ready) return <Loading />;
  return (
    <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: C.heroBg }, headerTintColor: C.heroText, headerTitleStyle: { fontWeight: '600' }, headerShadowVisible: false, headerBackTitle: 'Back' }}>
      {!token ? (
        <Stack.Screen name="Login" component={Login} options={{ headerShown: false }} />
      ) : (
        <>
          <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
          <Stack.Screen name="JobDetail" component={JobDetail} options={{ title: 'Job' }} />
        </>
      )}
    </Stack.Navigator>
  );
}

function ThemedNav() {
  const { scheme } = useTheme();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return (
    <NavigationContainer
      theme={{ ...base, colors: { ...base.colors, background: C.bg, card: C.card, text: C.ink, border: C.line, primary: C.ink, notification: C.bad } }}
    >
      <StatusBar style={'light'} />
      <SyncBar>
        <Root />
      </SyncBar>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider storageKey="drsolar_worker_token">
          <ThemedNav />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
