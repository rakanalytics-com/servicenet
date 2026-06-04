import { useState } from 'react';
import { useAuth } from '../context/AuthContext';

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  
  const { simpleLogin, register } = useAuth();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      if (isRegister) {
        await register(email, name, password, 'requester');
      } else {
        await simpleLogin(email);
      }
      window.location.href = '/';
    } catch (err) {
      setError(err.response?.data?.error || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-logo">🎫</div>
        <h1>ServiceNet</h1>
        <p>{isRegister ? 'Create your account' : 'Welcome back'}</p>
        
        {error && <div className="auth-error">{error}</div>}
        
        <form onSubmit={handleSubmit}>
          {isRegister && (
            <div className="auth-group">
              <label>Full Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="John Doe"
              />
            </div>
          )}
          
          <div className="auth-group">
            <label>Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="you@example.com"
            />
          </div>
          
          {isRegister && (
            <div className="auth-group">
              <label>Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="Choose a password"
              />
            </div>
          )}
          
          {!isRegister && (
            <>
              <div className="auth-group">
                <label>Password (not checked for demo)</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Anything works"
                />
              </div>
              <div className="auth-checkbox">
                <label>
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  Remember me
                </label>
              </div>
            </>
          )}
          
          <button type="submit" className="auth-btn" disabled={loading}>
            {loading ? 'Loading...' : (isRegister ? 'Register' : 'Login')}
          </button>
        </form>
        
        <div className="auth-footer">
          <button onClick={() => setIsRegister(!isRegister)} className="auth-switch">
            {isRegister ? 'Already have an account? Login' : 'Need an account? Register'}
          </button>
        </div>
        
        <div className="auth-test-credentials">
          <p>Test Login (password not checked):</p>
          <code>Email: admin@servicenet.com</code>
          <code>Password: anything works</code>
        </div>
      </div>
    </div>
  );
};

export default Login;