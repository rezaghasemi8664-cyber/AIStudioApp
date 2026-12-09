  const handleLogout = useCallback(() => {
    try {
      const user =
        typeof authService.getStoredCurrentUser === 'function' ? authService.getStoredCurrentUser() : null;

      if (user && typeof authService.removeUserPresence === 'function') {
        authService.removeUserPresence(user.id);
      }

      if (typeof socketService.disconnectSocket === 'function') {
        socketService.disconnectSocket();
      }

      if (typeof authService.logout === 'function') {
        authService.logout();
      }
    } catch (error) {
      console.error('[handleLogout] Error during logout:', error);
    }

    setCurrentUser(null);
    setNotifications([]);
    setUnreadCount(0);
    setIsExpired(false);
    setShowWelcomeBanner(false);
    setIsNotificationsOpen(false);
    setIsMobileNavOpen(false);
    setViewingNotification(null);
    setActiveTab('dashboard');
    setPortfolioAlert('none');
    setScalpingAlert(false);
  }, []);