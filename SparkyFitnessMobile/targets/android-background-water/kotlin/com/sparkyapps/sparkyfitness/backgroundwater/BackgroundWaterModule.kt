package com.sparkyapps.sparkyfitness.backgroundwater

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray
import org.json.JSONObject

/**
 * Lets JavaScript keep the copy of the login used by the "Log water"
 * shortcut, publish the user's chosen launcher shortcuts in exact order, and
 * pin any shortcut directly to the Android home screen.
 */
class BackgroundWaterModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = NAME

    /** Stores the JSON config, or erases it (and the water shortcut) when null. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun setConfig(json: String?): Boolean {
        val context = reactApplicationContext
        val saved = BackgroundWaterStore.save(context, json)
        if (json == null || !saved) {
            try {
                ShortcutManagerCompat.removeDynamicShortcuts(context, listOf(SHORTCUT_ID))
            } catch (e: Exception) {
                // The shortcut is a convenience; the stored copy is what matters.
            }
        } else {
            val prefs = context.getSharedPreferences(LABEL_PREFS, Context.MODE_PRIVATE)
            val savedItemsJson = prefs.getString(KEY_SHORTCUTS_JSON, null)
            if (savedItemsJson != null) {
                publishSavedShortcuts(context, savedItemsJson)
            } else if (prefs.getBoolean(KEY_LOG_WATER_ENABLED, true)) {
                publishLegacyWaterShortcut(context)
            }
        }
        return saved
    }

    /**
     * Legacy helper: labels the "Log water" shortcut in the app language and
     * puts it back while a login is stored. Kept for callers that do not use
     * `setLauncherShortcuts`.
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun refreshShortcut(shortLabel: String, longLabel: String): Boolean {
        val context = reactApplicationContext
        context.getSharedPreferences(LABEL_PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_SHORT_LABEL, shortLabel)
            .putString(KEY_LONG_LABEL, longLabel)
            .putBoolean(KEY_LOG_WATER_ENABLED, true)
            .apply()
        if (BackgroundWaterStore.load(context) == null) return false
        return publishLegacyWaterShortcut(context)
    }

    /**
     * Atomically replaces the Android dynamic launcher shortcuts with the
     * user's configured list (preserving exact slot rank). Pinned home-screen
     * shortcuts are updated separately via `updatePinnedShortcuts`.
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun setLauncherShortcuts(itemsJson: String): Boolean {
        val context = reactApplicationContext
        val items = parseShortcutList(itemsJson) ?: return false
        val waterItem = items.firstOrNull { it.nativeBackgroundWater }
        context.getSharedPreferences(LABEL_PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_SHORTCUTS_JSON, itemsJson)
            .putBoolean(KEY_LOG_WATER_ENABLED, waterItem != null)
            .apply {
                if (waterItem != null) {
                    putString(KEY_SHORT_LABEL, waterItem.title)
                    putString(KEY_LONG_LABEL, waterItem.longLabel ?: waterItem.title)
                }
            }
            .apply()
        return publishShortcutItems(context, items)
    }

    /** Returns a JSON array of shortcut IDs currently pinned on the Android home screen. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun getPinnedShortcutIds(): String {
        return try {
            val ids = ShortcutManagerCompat.getShortcuts(
                reactApplicationContext,
                ShortcutManagerCompat.FLAG_MATCH_PINNED
            ).map { it.id }
            JSONArray(ids).toString()
        } catch (e: Exception) {
            "[]"
        }
    }

    /**
     * Updates existing pinned home-screen shortcuts across the full catalog
     * without adding dynamic menu slots or changing dynamic shortcut ranks.
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun updatePinnedShortcuts(itemsJson: String): Boolean {
        val context = reactApplicationContext
        val items = parseShortcutList(itemsJson) ?: return false
        return try {
            val pinnedShortcuts = ShortcutManagerCompat.getShortcuts(
                context,
                ShortcutManagerCompat.FLAG_MATCH_PINNED
            )
            if (pinnedShortcuts.isEmpty()) return true
            val pinnedRanks = pinnedShortcuts.associate { it.id to it.rank }
            val dynamicRanks = ShortcutManagerCompat.getShortcuts(
                context,
                ShortcutManagerCompat.FLAG_MATCH_DYNAMIC
            ).associate { it.id to it.rank }
            val updates = items.mapNotNull { item ->
                val shortcutId = if (item.nativeBackgroundWater) SHORTCUT_ID else item.id
                val pinnedRank = pinnedRanks[shortcutId] ?: return@mapNotNull null
                buildShortcutInfo(
                    context,
                    item,
                    rank = (dynamicRanks[shortcutId] ?: pinnedRank).coerceAtLeast(0)
                )
            }
            if (updates.isEmpty()) return true
            ShortcutManagerCompat.updateShortcuts(context, updates)
        } catch (e: Exception) {
            false
        }
    }

    /** True when the current Android launcher supports pinning shortcuts to the home screen. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun isPinShortcutSupported(): Boolean {
        return try {
            ShortcutManagerCompat.isRequestPinShortcutSupported(reactApplicationContext)
        } catch (e: Exception) {
            false
        }
    }

    /** Requests the Android launcher to pin a single shortcut directly to the home screen. */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun pinLauncherShortcut(itemJson: String): Boolean {
        val context = reactApplicationContext
        return try {
            if (!ShortcutManagerCompat.isRequestPinShortcutSupported(context)) {
                return false
            }
            val item = parseShortcutItem(JSONObject(itemJson)) ?: return false
            val shortcutId = if (item.nativeBackgroundWater) SHORTCUT_ID else item.id
            val existingRank = (ShortcutManagerCompat.getShortcuts(
                context,
                ShortcutManagerCompat.FLAG_MATCH_DYNAMIC
            ).firstOrNull { it.id == shortcutId }?.rank ?: 0).coerceAtLeast(0)
            val shortcut = buildShortcutInfo(context, item, rank = existingRank) ?: return false
            ShortcutManagerCompat.requestPinShortcut(context, shortcut, null)
        } catch (e: Exception) {
            false
        }
    }

    private data class LauncherShortcutItem(
        val id: String,
        val title: String,
        val longLabel: String?,
        val icon: String,
        val nativeBackgroundWater: Boolean,
    )

    private fun parseShortcutList(itemsJson: String): List<LauncherShortcutItem>? {
        return try {
            val array = JSONArray(itemsJson)
            buildList(array.length()) {
                for (i in 0 until array.length()) {
                    val obj = array.optJSONObject(i) ?: continue
                    parseShortcutItem(obj)?.let { add(it) }
                }
            }
        } catch (e: Exception) {
            null
        }
    }

    private fun parseShortcutItem(obj: JSONObject): LauncherShortcutItem? {
        val id = obj.optString("id", "").trim()
        val title = obj.optString("title", "").trim()
        if (id.isEmpty() || title.isEmpty()) return null
        val longLabel = obj.optString("longLabel", "").trim().ifEmpty { null }
        val icon = obj.optString("icon", "").trim()
        val nativeBackgroundWater = obj.optBoolean("nativeBackgroundWater", false)
        return LauncherShortcutItem(
            id = id,
            title = title,
            longLabel = longLabel,
            icon = icon,
            nativeBackgroundWater = nativeBackgroundWater,
        )
    }

    private fun publishSavedShortcuts(context: Context, itemsJson: String): Boolean {
        val items = parseShortcutList(itemsJson) ?: return false
        return publishShortcutItems(context, items)
    }

    private fun publishShortcutItems(
        context: Context,
        items: List<LauncherShortcutItem>,
    ): Boolean {
        return try {
            val shortcuts = items.mapIndexedNotNull { index, item ->
                buildShortcutInfo(context, item, rank = index)
            }
            ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts)
        } catch (e: Exception) {
            false
        }
    }

    private fun buildShortcutInfo(
        context: Context,
        item: LauncherShortcutItem,
        rank: Int,
    ): ShortcutInfoCompat? {
        if (item.nativeBackgroundWater) {
            if (BackgroundWaterStore.load(context) == null) return null
            val intent = Intent(context, LogWaterActivity::class.java).apply {
                action = Intent.ACTION_VIEW
            }
            return ShortcutInfoCompat.Builder(context, SHORTCUT_ID)
                .setShortLabel(item.title)
                .setLongLabel(item.longLabel ?: item.title)
                .setIcon(shortcutIcon(context, item.icon.ifEmpty { ICON_NAME }))
                .setIntent(intent)
                .setRank(rank)
                .build()
        }

        val launchComponent =
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.component
                ?: reactApplicationContext.currentActivity?.componentName
                ?: return null
        val intent = Intent().apply {
            component = launchComponent
            action = EXPO_QUICK_ACTION_INTENT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                val bundle = PersistableBundle().apply {
                    putString("id", item.id)
                    putString("title", item.title)
                    if (item.icon.isNotEmpty()) putString("icon", item.icon)
                }
                putExtra(EXPO_QUICK_ACTION_EXTRA, bundle)
            } else {
                val bundle = Bundle().apply {
                    putString("id", item.id)
                    putString("title", item.title)
                    if (item.icon.isNotEmpty()) putString("icon", item.icon)
                }
                putExtra(EXPO_QUICK_ACTION_EXTRA, bundle)
            }
        }
        return ShortcutInfoCompat.Builder(context, item.id)
            .setShortLabel(item.title)
            .setLongLabel(item.longLabel ?: item.title)
            .setIcon(shortcutIcon(context, item.icon))
            .setIntent(intent)
            .setRank(rank)
            .build()
    }

    private fun publishLegacyWaterShortcut(context: Context): Boolean {
        return try {
            val labels = context.getSharedPreferences(LABEL_PREFS, Context.MODE_PRIVATE)
            val intent = Intent(context, LogWaterActivity::class.java).apply {
                action = Intent.ACTION_VIEW
            }
            val shortcut = ShortcutInfoCompat.Builder(context, SHORTCUT_ID)
                .setShortLabel(labels.getString(KEY_SHORT_LABEL, null) ?: "Log water")
                .setLongLabel(
                    labels.getString(KEY_LONG_LABEL, null)
                        ?: "Log water without opening the app"
                )
                .setIcon(shortcutIcon(context, ICON_NAME))
                .setIntent(intent)
                .build()
            ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
        } catch (e: Exception) {
            // The shortcut is a convenience; the stored copy is what matters.
            false
        }
    }

    // Copied into the app's resources by plugins/withBackgroundWater.ts. Looked
    // up by name because the app's R class lives in a package that differs
    // between the dev and production builds.
    private fun shortcutIcon(context: Context, iconName: String): IconCompat {
        val icon = if (iconName.isNotEmpty()) {
            context.resources.getIdentifier(iconName, "drawable", context.packageName)
        } else {
            0
        }
        return IconCompat.createWithResource(
            context,
            if (icon != 0) icon else context.applicationInfo.icon
        )
    }

    companion object {
        const val NAME = "BackgroundWater"
        const val SHORTCUT_ID = "log-water-background"
        private const val ICON_NAME = "ic_shortcut_log_water"
        private const val EXPO_QUICK_ACTION_INTENT = "expo.modules.quickactions.SHORTCUT"
        private const val EXPO_QUICK_ACTION_EXTRA = "shortcut_data"
        // Not the encrypted store: the labels and layout are not secret, and
        // they have to outlive a sign-out so the next sign-in is labelled right away.
        private const val LABEL_PREFS = "sparky_background_water_shortcut"
        private const val KEY_SHORT_LABEL = "short_label"
        private const val KEY_LONG_LABEL = "long_label"
        private const val KEY_LOG_WATER_ENABLED = "log_water_enabled"
        private const val KEY_SHORTCUTS_JSON = "launcher_shortcuts_json"
    }
}
