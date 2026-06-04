import React, { createContext, useState, useContext, useEffect } from 'react';
import axios from 'axios';

const API = axios.create({ baseURL: 'http://localhost:5000/api' });

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessToken, setAccessToken] = useState(localStorage.getItem('accessToken'));

  useEffect(() => {
    if (accessToken) {
      API.defaults.headers.common['Authorization'] = `Bearer ${accessToken}`;
    } else {
      delete API.defaults.headers.common['Authorization'];
    }
  }, [accessToken]);

  useEffect(() => {
    const loadUser = async () => {
      if (accessToken) {
        try {
          const res = await API.get('/auth/me');
          setUser(res.data);
        } catch (error) {
          console.error('Load user error:', error);
          localStorage.removeItem('accessToken');
          localStorage.removeItem('refreshToken');
          setAccessToken(null);
        }
      }
      setLoading(false);
    };
    loadUser();
  }, [accessToken]);

  // Simple login - no password check (for testing)
  const simpleLogin = async (email) => {
    const res = await API.post('/auth/simple-login', { Email: email });
    const { accessToken, refreshToken, user } = res.data;
    localStorage.setItem('accessToken', accessToken);
    localStorage.setItem('refreshToken', refreshToken);
    setAccessToken(accessToken);
    setUser(user);
    return user;
  };

  const login = async (email, password, rememberMe) => {
    const res = await API.post('/auth/login', { Email: email, Password: password, RememberMe: rememberMe });
    const { accessToken, refreshToken, user } = res.data;
    localStorage.setItem('accessToken', accessToken);
    localStorage.setItem('refreshToken', refreshToken);
    setAccessToken(accessToken);
    setUser(user);
    return user;
  };

  const register = async (email, name, password, role) => {
    const res = await API.post('/auth/register', { Email: email, FullName: name, Password: password, Role: role });
    const { accessToken, refreshToken, user } = res.data;
    localStorage.setItem('accessToken', accessToken);
    localStorage.setItem('refreshToken', refreshToken);
    setAccessToken(accessToken);
    setUser(user);
    return user;
  };

  const logout = async () => {
    try {
      await API.post('/auth/logout');
    } catch (error) {
      console.error('Logout error:', error);
    }
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    setAccessToken(null);
    setUser(null);
  };

  const isAuthenticated = !!user;
  const isAdmin = user?.role === 'admin';
  const isAgent = user?.role === 'agent' || user?.role === 'admin';
  const isRequester = user?.role === 'requester';

  return (
    <AuthContext.Provider value={{
      user,
      login,
      simpleLogin,
      register,
      logout,
      loading,
      isAuthenticated,
      isAdmin,
      isAgent,
      isRequester,
      accessToken,
      API
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;