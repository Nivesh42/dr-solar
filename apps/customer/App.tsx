import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Text } from 'react-native';
import { AuthProvider, useAuth, Loading, C } from './src/kit';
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

const icon = (e: string) => ({ focused }: { focused: boolean }) => <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.5 }}>{e}</Text>;

function MainTabs() {
  return (
    <Tabs.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.brandDark,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="Home" component={Home} options={{ tabBarIcon: icon('☀️') }} />
      <Tabs.Screen name="Bookings" component={Bookings} options={{ tabBarIcon: icon('📋'), title: 'My services' }} />
      <Tabs.Screen name="AMC" component={Amc} options={{ tabBarIcon: icon('🔁'), title: 'My AMC' }} />
      <Tabs.Screen name="Account" component={Account} options={{ tabBarIcon: icon('👤') }} />
    </Tabs.Navigator>
  );
}

function Root() {
  const { ready, token, user } = useAuth();
  if (!ready) return <Loading />;
  const needsProfile = token && (!user?.name || !user?.phone);
  return (
    <Stack.Navigator screenOptions={{ headerTintColor: C.navy, headerTitleStyle: { fontWeight: '700' }, headerBackTitle: 'Back' }}>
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

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider storageKey="drsolar_customer_token">
        <NavigationContainer theme={{ ...DefaultTheme, colors: { ...DefaultTheme.colors, background: C.bg, primary: C.brandDark } }}>
          <StatusBar style="dark" />
          <Root />
        </NavigationContainer>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
