package com.pbjorklund.liner;

import android.service.notification.NotificationListenerService;

/**
 * Holds the "read media sessions" capability, which Android grants only to a notification
 * listener the user approves. It reads no notifications: NowPlaying uses the media session list.
 */
public final class Listening extends NotificationListenerService {}
