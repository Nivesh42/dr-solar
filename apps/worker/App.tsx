import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Text } from 'react-native';
import { AuthProvider, useAuth, Loading, C } from './src/kit';
import Login from './src/screens/Login';
import Jobs from './src/screens/Jobs';
import JobDetail from './src/screens/JobDetail';
import Earnings from './src/screens/Earnings';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
const icon = (e: string) => ({ focused }: { focused: boolean }) => <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.5 }}>{e}</Text>;

function MainTabs() {
  return (
    <Tabs.Navigator screenOptions={{ headerStyle: { backgroundColor: C.navy }, headerTintColor: '#fff', tabBarActiveTintColor: C.navy, tabBarLabelStyle: { fontSize: 12, fontWeight: '600' } }}>
      <Tabs.Screen name="Today" component={Jobs} initialParams={{ scope: 'today' }} options={{ tabBarIcon: icon('📍'), title: "Today's jobs" }} />
      <Tabs.Screen name="Upcoming" component={Jobs} initialParams={{ scope: 'upcoming' }} options={{ tabBarIcon: icon('🗓️') }} />
      <Tabs.Screen name="Done" component={Jobs} initialParams={{ scope: 'done' }} options={{ tabBarIcon: icon('✅'), title: 'Completed' }} />
      <Tabs.Screen name="Earnings" component={Earnings} options={{ tabBarIcon: icon('💰'), title: 'Me' }} />
    </Tabs.Navigator>
  );
}

function Root() {
  const { ready, token } = useAuth();
  if (!ready) return <Loading />;
  return (
    <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: C.navy }, headerTintColor: '#fff', headerTitleStyle: { fontWeight: '700' }, headerBackTitle: 'Back' }}>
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

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider storageKey="drsolar_worker_token">
        <NavigationContainer theme={{ ...DefaultTheme, colors: { ...DefaultTheme.colors, background: C.bg, primary: C.navy } }}>
          <StatusBar style="light" />
          <Root />
        </NavigationContainer>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
