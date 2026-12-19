import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.jsx';
import Header from './components/Header.jsx';
import CheckoutPage from './pages/CheckoutPage.jsx';
import HomePage from './pages/HomePage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import MockGatewayPage from './pages/MockGatewayPage.jsx';
import MyBookingsPage from './pages/MyBookingsPage.jsx';
import SeatSelectionPage from './pages/SeatSelectionPage.jsx';
import ShowsPage from './pages/ShowsPage.jsx';
import SignupPage from './pages/SignupPage.jsx';

// Pages that need a logged-in user. Anyone else is sent to /login
// and brought back here afterwards (see LoginPage redirect).
function ProtectedRoute({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return children;
}

function NotFoundPage() {
  return (
    <main className="page page-narrow">
      <h1>Page not found</h1>
      <p className="muted">
        That page does not exist. <Link to="/">Go to the home page</Link>
      </p>
    </main>
  );
}

export default function App() {
  return (
    <div className="app">
      <Header />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/movies/:movieId/shows" element={<ShowsPage />} />
        <Route path="/shows/:showId/seats" element={<SeatSelectionPage />} />
        <Route
          path="/checkout/:bookingId"
          element={
            <ProtectedRoute>
              <CheckoutPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/checkout/:bookingId/pay"
          element={
            <ProtectedRoute>
              <MockGatewayPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/my-bookings"
          element={
            <ProtectedRoute>
              <MyBookingsPage />
            </ProtectedRoute>
          }
        />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <footer className="footer">
        <p>
          CineBook — a full-stack ticket booking project by Utkarsh Shukla
          (React + Express + PostgreSQL).
        </p>
      </footer>
    </div>
  );
}
