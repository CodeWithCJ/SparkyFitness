package expo.modules.watchconnectivity.garmin

import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException

/** How long a connection to the simulator's port may take to open. */
internal const val GARMIN_SIMULATOR_CONNECT_TIMEOUT_MS = 1_000

/**
 * How long a new connection must stay open before it counts as accepted. A
 * connection the SDK did not accept (another client got there first) is
 * reset when the SDK closes its listener, well within this.
 */
internal const val GARMIN_SIMULATOR_ACCEPT_CHECK_MS = 300

/** How long a read may wait when checking that a held connection is still open. */
internal const val GARMIN_SIMULATOR_ALIVE_CHECK_MS = 10

/**
 * Keeps the Connect IQ simulator's ADB port closed while the simulator switch
 * is off, in the process that runs on the simulator's SDK.
 *
 * The SDK's server thread (`AdbConnection`, SDK 2.4.0) listens on the port
 * only while no client is connected: it closes its `ServerSocket` once it
 * accepts one, and opens it again when that client leaves. Nothing in the
 * SDK closes the listener for good: `ConnectIQ.shutdown()` leaves that thread
 * running, and `AdbConnection.disconnect()` closes the client before it
 * interrupts the thread, so the thread can loop back, open the port again and
 * then dereference a null client and take the process down. So while the
 * switch is off the link connects to the port itself and holds that
 * connection, sending nothing on it: the SDK takes it for the simulator and
 * stops listening, and the link sends nothing to it ([GarminSimulatorPolicy]).
 * The SDK writes only to the client it accepted, so a message it already had
 * when the switch went off can be written into this connection, where it is
 * dropped. Releasing it (the switch back on) lets the SDK listen again, so
 * the simulator can connect without the app restarting.
 *
 * [hold] and [release] do network work: call them off the main thread.
 * [isHeld] may be read from any thread.
 */
internal class GarminSimulatorPort(
  private val connect: (port: Int) -> Socket = { port ->
    val socket = Socket()
    try {
      socket.connect(InetSocketAddress(InetAddress.getLoopbackAddress(), port), GARMIN_SIMULATOR_CONNECT_TIMEOUT_MS)
    } catch (e: IOException) {
      try {
        socket.close()
      } catch (_: IOException) {
      }
      throw e
    }
    socket
  },
  private val acceptCheckMs: Int = GARMIN_SIMULATOR_ACCEPT_CHECK_MS
) {
  @Volatile private var socket: Socket? = null

  /**
   * Whether this link holds a connection to the port now, as far as this end
   * knows. It includes a new connection still being checked ([hold]): the SDK
   * may have taken it for the simulator already.
   */
  val isHeld: Boolean
    get() = socket?.let { !it.isClosed } ?: false

  /**
   * Connects to [port] and keeps the connection when the other end accepted
   * it: it stays open for [acceptCheckMs]. Returns whether the port is held.
   * Refused (another client is connected, so the port is closed already, or
   * nothing listens) or reset (another client was accepted first): returns
   * false and holds nothing. A connection already held is checked first, and
   * replaced when the other end has closed it.
   */
  fun hold(port: Int): Boolean {
    val current = socket
    if (current != null) {
      if (stillOpen(current, GARMIN_SIMULATOR_ALIVE_CHECK_MS)) return true
      socket = null
      closeQuietly(current)
    }
    val opened = try {
      connect(port)
    } catch (_: IOException) {
      return false
    }
    // Counted as held while it is checked: the SDK reports a client as soon
    // as it accepts it, well before the check ends.
    socket = opened
    if (!stillOpen(opened, acceptCheckMs)) {
      socket = null
      closeQuietly(opened)
      return false
    }
    return true
  }

  /**
   * Whether [socket] is still open at the other end: nothing but data
   * arrives within [timeoutMs]. Data proves the SDK accepted the connection
   * (it writes only to its client) and is dropped; the end of the stream, or
   * a reset, means it is not a connection the SDK keeps.
   */
  private fun stillOpen(socket: Socket, timeoutMs: Int): Boolean = try {
    socket.soTimeout = timeoutMs
    val input = socket.getInputStream()
    if (input.read() < 0) {
      false
    } else {
      input.skip(input.available().toLong())
      true
    }
  } catch (_: SocketTimeoutException) {
    true
  } catch (_: IOException) {
    false
  }

  /** Closes the held connection, if any; the SDK then listens again. */
  fun release() {
    val held = socket ?: return
    socket = null
    closeQuietly(held)
  }

  private fun closeQuietly(socket: Socket) {
    try {
      socket.close()
    } catch (_: IOException) {
    }
  }
}
