package expo.modules.watchconnectivity.garmin

import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicInteger
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GarminSimulatorPortTest {
  /**
   * Listens the way the Connect IQ SDK's ADB server thread does (SDK 2.4.0):
   * while no client is connected; it closes its listener once it accepts one,
   * reads until that client leaves, then listens again.
   */
  private class SdkLikeServer(val port: Int) {
    @Volatile private var stopped = false
    @Volatile private var current: Socket? = null
    val accepted = AtomicInteger(0)

    /** Closes the connected client from this end, as an SDK error would. */
    fun dropClient() {
      current?.close()
    }

    private val thread = Thread {
      while (!stopped) {
        val server = try {
          ServerSocket().apply {
            reuseAddress = true
            bind(InetSocketAddress(InetAddress.getLoopbackAddress(), port))
            soTimeout = 100
          }
        } catch (_: IOException) {
          Thread.sleep(20)
          continue
        }
        var client: Socket? = null
        while (!stopped && client == null) {
          try {
            client = server.accept()
          } catch (_: SocketTimeoutException) {
          }
        }
        server.close()
        val connected = client ?: break
        current = connected
        accepted.incrementAndGet()
        try {
          while (connected.getInputStream().read() != -1) {
            // The SDK hands what it reads to the app; nothing to do here.
          }
        } catch (_: IOException) {
        }
        connected.close()
      }
    }.apply {
      isDaemon = true
      start()
    }

    fun stop() {
      stopped = true
      thread.join(2_000)
    }
  }

  private val servers = mutableListOf<SdkLikeServer>()
  private val sockets = mutableListOf<Socket>()

  @After
  fun tearDown() {
    sockets.forEach { runCatching { it.close() } }
    servers.forEach { it.stop() }
  }

  private fun freePort(): Int = ServerSocket(0).use { it.localPort }

  private fun server(port: Int): SdkLikeServer = SdkLikeServer(port).also { servers.add(it) }

  private fun connectTo(port: Int): Socket =
    Socket().apply {
      connect(InetSocketAddress(InetAddress.getLoopbackAddress(), port), 500)
      sockets.add(this)
    }

  private fun canConnect(port: Int): Boolean = try {
    connectTo(port).close()
    true
  } catch (_: IOException) {
    false
  }

  private fun waitFor(timeoutMs: Long, condition: () -> Boolean): Boolean {
    val until = System.currentTimeMillis() + timeoutMs
    while (System.currentTimeMillis() < until) {
      if (condition()) return true
      Thread.sleep(20)
    }
    return condition()
  }

  @Test
  fun holdingThePortClosesItToEveryoneElse() {
    val port = freePort()
    val sdk = server(port)
    assertTrue(waitFor(2_000) { canConnect(port) })
    // The probe above was a client too; wait until the SDK listens again.
    assertTrue(waitFor(2_000) { sdk.accepted.get() == 1 })
    val holder = GarminSimulatorPort()

    assertTrue(waitFor(2_000) { holder.hold(port) })
    assertTrue(holder.isHeld)
    // The SDK took the held connection for the simulator and stopped
    // listening: nobody else can connect.
    assertFalse(canConnect(port))
    holder.release()
  }

  @Test
  fun lettingGoLetsTheSimulatorConnectAgain() {
    val port = freePort()
    server(port)
    val holder = GarminSimulatorPort()
    assertTrue(waitFor(2_000) { holder.hold(port) })
    assertFalse(canConnect(port))

    holder.release()

    assertFalse(holder.isHeld)
    assertTrue(waitFor(2_000) { canConnect(port) })
  }

  @Test
  fun aHeldConnectionTheOtherEndClosedIsReplaced() {
    val port = freePort()
    val sdk = server(port)
    val holder = GarminSimulatorPort()
    assertTrue(waitFor(2_000) { holder.hold(port) })
    assertEquals(1, sdk.accepted.get())

    // The SDK lets go of the connection and listens again.
    sdk.dropClient()

    // Holding again notices it and connects anew, closing the port again.
    assertTrue(waitFor(2_000) { holder.hold(port) && sdk.accepted.get() == 2 })
    assertTrue(holder.isHeld)
    assertFalse(canConnect(port))
    holder.release()
  }

  @Test
  fun aSimulatorAlreadyConnectedKeepsThePortClosedAndNothingIsHeld() {
    val port = freePort()
    val sdk = server(port)
    assertTrue(waitFor(2_000) {
      try {
        connectTo(port)
        true
      } catch (_: IOException) {
        false
      }
    })
    assertTrue(waitFor(2_000) { sdk.accepted.get() == 1 })
    val holder = GarminSimulatorPort()

    // The port is closed while that client stays: refused, so nothing to hold.
    assertFalse(holder.hold(port))
    assertFalse(holder.isHeld)
    assertEquals(1, sdk.accepted.get())
  }

  @Test
  fun nothingListeningHoldsNothing() {
    val holder = GarminSimulatorPort()

    assertFalse(holder.hold(freePort()))
    assertFalse(holder.isHeld)
    // Letting go of nothing is fine.
    holder.release()
  }

  @Test
  fun aConnectionTheOtherEndDropsIsNotHeld() {
    // A listener that accepts and closes at once, like a connection the SDK
    // reset because another client got there first.
    val listener = ServerSocket().apply {
      reuseAddress = true
      bind(InetSocketAddress(InetAddress.getLoopbackAddress(), 0))
    }
    val closer = Thread {
      try {
        listener.accept().close()
      } catch (_: IOException) {
      }
    }.apply {
      isDaemon = true
      start()
    }
    // A long accept check, so a slow machine still sees the close within it.
    val holder = GarminSimulatorPort(acceptCheckMs = 2_000)

    assertFalse(holder.hold(listener.localPort))
    assertFalse(holder.isHeld)
    closer.join(2_000)
    listener.close()
  }
}
