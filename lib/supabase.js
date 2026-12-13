import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://jpitwlosmrvkgdlveawt.supabase.co/rest/v1/';
const supabaseAnonKey = 'sb_publishable_o8dLqwOY3-58tFZrJJC3Yg_NeYbm0xs';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
