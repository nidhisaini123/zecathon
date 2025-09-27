// Utility function to get the correct redirect URL based on environment
export const getRedirectUrl = (path = '/login-success') => {
  // Check if we're in production environment
  const isProduction = import.meta.env.PROD;
  
  if (isProduction) {
    // In production, use the actual domain or IP
    // You can replace this with your actual domain when configured
    const productionUrl = 'http://ec2-13-232-157-80.ap-south-1.compute.amazonaws.com';
    return `${productionUrl}${path}`;
  } else {
    // In development, use localhost
    return `${window.location.origin}${path}`;
  }
};

// Alternative approach using environment variables
export const getRedirectUrlFromEnv = (path = '/login-success') => {
  const baseUrl = import.meta.env.VITE_APP_URL || window.location.origin;
  return `${baseUrl}${path}`;
};

// More robust approach that checks multiple sources
export const getDynamicRedirectUrl = (path = '/login-success') => {
  // Debug logging
  console.log('Environment Debug:', {
    DEV: import.meta.env.DEV,
    PROD: import.meta.env.PROD,
    VITE_APP_URL: import.meta.env.VITE_APP_URL,
    origin: window.location.origin
  });
  
  // Check if we're in development mode
  if (import.meta.env.DEV) {
    console.log('Using development URL:', `${window.location.origin}${path}`);
    return `${window.location.origin}${path}`;
  }
  
  // Check if we have an environment variable
  if (import.meta.env.VITE_APP_URL) {
    console.log('Using VITE_APP_URL:', `${import.meta.env.VITE_APP_URL}${path}`);
    return `${import.meta.env.VITE_APP_URL}${path}`;
  }
  
  // Check if we're in production
  if (import.meta.env.PROD) {
    const productionUrl = 'http://ec2-13-232-157-80.ap-south-1.compute.amazonaws.com';
    console.log('Using production URL:', `${productionUrl}${path}`);
    return `${productionUrl}${path}`;
  }
  
  // Fallback to current origin
  console.log('Using fallback URL:', `${window.location.origin}${path}`);
  return `${window.location.origin}${path}`;
}; 