import { NavigationContainer, DefaultTheme, DarkTheme, useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ClipboardList, House, Repeat, UserRound } from 'lucide-react-native';
import { AuthProvider, useAuth, Loading, C, tabIcon, ThemeProvider, useTheme } from './src/kit';
import SyncBar from './src/SyncBar';
import { usePushTaps } from './src/push';
import Login from './src/screens/Login';
import ProfileSetup from './src/screens/ProfileSetup';
import Home from './src/screens/Home';
import Bookings from './src/screens/Bookings';
import Amc from './src/screens/Amc';
import Account from './src/screens/Account';
import SiteForm from './src/screens/SiteForm';
import Book from './src/screens/Book';
import BookingDetail from './src/screens/BookingDetail';
import ScheduleVisit from './src/screens/ScheduleVisit';
import Notifications from './src/screens/Notifications';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

function MainTabs() {
  const nav = useNavigation<any>();
  usePushTaps((id) => nav.navigate('BookingDetail', { id }));
  return (
    <Tabs.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.ink,
        tabBarInactiveTintColor: C.faint,
        tabBarLabelStyle: { fontSize: 11.5, fontWeight: '500' },
        tabBarStyle: { borderTopColor: C.line, backgroundColor: C.card },
      }}
    >
      <Tabs.Screen name="Home" component={Home} options={{ tabBarIcon: tabIcon(House) }} />
      <Tabs.Screen name="Bookings" component={Bookings} options={{ tabBarIcon: tabIcon(ClipboardList), title: 'My services' }} />
      <Tabs.Screen name="AMC" component={Amc} options={{ tabBarIcon: tabIcon(Repeat), title: 'My AMC' }} />
      <Tabs.Screen name="Account" component={Account} options={{ tabBarIcon: tabIcon(UserRound) }} />
    </Tabs.Navigator>
  );
}

function Root() {
  const { ready, token, user } = useAuth();
  if (!ready) return <Loading />;
  const needsProfile = token && (!user?.name || !user?.phone);
  return (
    <Stack.Navigator screenOptions={{ headerTintColor: C.ink, headerTitleStyle: { fontWeight: '600' }, headerShadowVisible: false, headerStyle: { backgroundColor: C.bg }, headerBackTitle: 'Back' }}>
      {!token ? (
        <Stack.Screen name="Login" component={Login} options={{ headerShown: false }} />
      ) : needsProfile ? (
        <Stack.Screen name="ProfileSetup" component={ProfileSetup} options={{ title: 'Your details' }} />
      ) : (
        <>
          <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
          <Stack.Screen name="SiteForm" component={SiteForm} options={{ title: 'My solar system' }} />
          <Stack.Screen name="Book" component={Book} options={{ title: 'Book a service' }} />
          <Stack.Screen name="BookingDetail" component={BookingDetail} options={{ title: 'Service details' }} />
          <Stack.Screen name="ScheduleVisit" component={ScheduleVisit} options={{ title: 'Pick a date & time' }} />
          <Stack.Screen name="Notifications" component={Notifications} options={{ title: 'Notifications' }} />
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
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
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
        <AuthProvider storageKey="drsolar_customer_token">
          <ThemedNav />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
