package com.armymesh.app;

import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.util.Base64;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;
import com.hoho.android.usbserial.util.SerialInputOutputManager;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "UsbSerial")
public class UsbSerialPlugin extends Plugin {
    private UsbManager manager;
    private String permissionAction;
    private PluginCall pendingOpen;
    private UsbDevice selected;
    private UsbSerialPort port;
    private UsbDeviceConnection connection;
    private SerialInputOutputManager io;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private int generation;
    private AlertDialog chooser;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private long permissionDeadline;
    private final Runnable permissionWatch = new Runnable() {
        @Override public void run() {
            finishPermission(false);
            synchronized (UsbSerialPlugin.this) {
                if (pendingOpen != null) mainHandler.postDelayed(this, 300);
            }
        }
    };

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
            if (permissionAction.equals(intent.getAction())) {
                synchronized (UsbSerialPlugin.this) {
                    // Some devices omit fill-in extras for immutable PendingIntents.
                    // Permission is always verified with UsbManager, never trusted from extras.
                    if (pendingOpen == null || selected == null) return;
                    if (device != null && selected.getDeviceId() != device.getDeviceId()) return;
                }
                finishPermission(true);
            } else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(intent.getAction())) {
                synchronized (UsbSerialPlugin.this) {
                    if (selected == null || device == null || selected.getDeviceId() != device.getDeviceId()) return;
                    closePort();
                }
                notifyListeners("disconnected", new JSObject().put("message", "USB-прилад від’єднано"));
            }
        }
    };

    @Override public void load() {
        manager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        permissionAction = getContext().getPackageName() + ".USB_PERMISSION";
        IntentFilter filter = new IntentFilter(permissionAction);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        ContextCompat.registerReceiver(getContext(), receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @PluginMethod public void requestPort(PluginCall call) {
        List<UsbSerialDriver> drivers = UsbSerialProber.getDefaultProber().findAllDrivers(manager);
        if (drivers.isEmpty()) {
            int count = manager.getDeviceList().size();
            call.reject(count == 0
                ? "Android не бачить USB-приладів. Перевірте кабель, USB Host/OTG або спробуйте OTG-перехідник."
                : "Android бачить USB-прилад, але сумісний послідовний порт не знайдено (CP210x/CH340/CDC/FTDI).");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (chooser != null) { call.reject("Вибір USB-приладу вже відкрито"); return; }
            String[] labels = new String[drivers.size()];
            for (int i = 0; i < drivers.size(); i++) {
                UsbDevice device = drivers.get(i).getDevice();
                labels[i] = (device.getProductName() == null ? "USB Serial" : device.getProductName())
                    + String.format(" · %04x:%04x", device.getVendorId(), device.getProductId());
            }
            chooser = new AlertDialog.Builder(getActivity())
                .setTitle("Оберіть USB-прилад")
                .setItems(labels, (dialog, index) -> {
                    UsbDevice device = drivers.get(index).getDevice();
                    call.resolve(new JSObject().put("deviceId", device.getDeviceId())
                        .put("vendorId", device.getVendorId()).put("productId", device.getProductId()));
                })
                .setNegativeButton("Скасувати", (dialog, which) -> call.reject("Вибір USB скасовано", "CANCELLED"))
                .setOnCancelListener(dialog -> call.reject("Вибір USB скасовано", "CANCELLED"))
                .create();
            chooser.setOnDismissListener(dialog -> chooser = null);
            chooser.show();
        });
    }

    @PluginMethod public synchronized void open(PluginCall call) {
        if (port != null || pendingOpen != null) { call.reject("USB-порт уже відкрито або очікується дозвіл"); return; }
        Integer id = call.getInt("deviceId");
        UsbDevice device = null;
        for (UsbDevice candidate : manager.getDeviceList().values()) {
            if (id != null && candidate.getDeviceId() == id) { device = candidate; break; }
        }
        if (device == null) { call.reject("USB-прилад уже від’єднано"); return; }
        selected = device;
        if (manager.hasPermission(device)) {
            UsbDevice grantedDevice = device;
            worker.execute(() -> openDevice(call, grantedDevice));
        } else {
            pendingOpen = call;
            // Bind device identity before creating the immutable PendingIntent.
            Intent intent = new Intent(permissionAction).setPackage(getContext().getPackageName())
                .putExtra(UsbManager.EXTRA_DEVICE, device);
            PendingIntent permission = PendingIntent.getBroadcast(getContext(), 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            permissionDeadline = SystemClock.elapsedRealtime() + 45000;
            mainHandler.postDelayed(permissionWatch, 300);
            try { manager.requestPermission(device, permission); }
            catch (Exception error) {
                pendingOpen = null;
                mainHandler.removeCallbacks(permissionWatch);
                selected = null;
                call.reject("Не вдалося запитати USB-дозвіл Android: " + error.getMessage(), error);
            }
        }
    }

    private synchronized void finishPermission(boolean answerReceived) {
        if (pendingOpen == null || selected == null) return;
        boolean granted = manager.hasPermission(selected);
        boolean expired = SystemClock.elapsedRealtime() >= permissionDeadline;
        if (!granted && !answerReceived && !expired) return;
        PluginCall call = pendingOpen;
        UsbDevice device = selected;
        pendingOpen = null;
        mainHandler.removeCallbacks(permissionWatch);
        if (granted) worker.execute(() -> openDevice(call, device));
        else {
            selected = null;
            call.reject(expired
                ? "Android не підтвердив USB-дозвіл за 45 секунд. Від’єднайте кабель і повторіть підключення."
                : "Доступ до USB відхилено. Підключіться знову й надайте дозвіл Android.");
        }
    }

    @Override protected void handleOnResume() { finishPermission(false); }

    private synchronized void openDevice(PluginCall call, UsbDevice device) {
        try {
            if (selected == null || selected.getDeviceId() != device.getDeviceId()) throw new IllegalStateException("Підключення скасовано");
            UsbSerialDriver driver = UsbSerialProber.getDefaultProber().probeDevice(device);
            if (driver == null || driver.getPorts().isEmpty()) throw new IllegalStateException("Драйвер USB не знайдено");
            connection = manager.openDevice(device);
            if (connection == null) throw new IllegalStateException("Не вдалося відкрити USB. Закрийте інші програми, які використовують прилад.");
            port = driver.getPorts().get(0);
            port.open(connection);
            port.setParameters(call.getInt("baudRate", 115200), 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE);
            final int currentGeneration = ++generation;
            io = new SerialInputOutputManager(port, new SerialInputOutputManager.Listener() {
                @Override public void onNewData(byte[] data) {
                    synchronized (UsbSerialPlugin.this) {
                        if (currentGeneration != generation) return;
                    }
                    notifyListeners("data", new JSObject().put("data", Base64.encodeToString(data, Base64.NO_WRAP)));
                }
                @Override public void onRunError(Exception error) {
                    synchronized (UsbSerialPlugin.this) {
                        if (currentGeneration != generation) return;
                        closePort();
                    }
                    notifyListeners("disconnected", new JSObject().put("message", "USB-з’єднання втрачено: " + error.getMessage()));
                }
            });
            io.start();
            call.resolve();
        } catch (Exception error) {
            closePort(); call.reject("Не вдалося відкрити USB: " + error.getMessage(), error);
        }
    }

    @PluginMethod public void write(PluginCall call) {
        final String data = call.getString("data");
        final int expectedGeneration;
        synchronized (this) { expectedGeneration = generation; }
        worker.execute(() -> {
            synchronized (UsbSerialPlugin.this) {
                try {
                    if (port == null || expectedGeneration != generation) throw new IllegalStateException("USB-порт закрито");
                    if (data == null) throw new IllegalArgumentException("Відсутні дані");
                    port.write(Base64.decode(data, Base64.DEFAULT), 3000);
                    call.resolve();
                } catch (Exception error) { call.reject("Помилка запису USB: " + error.getMessage(), error); }
            }
        });
    }

    @PluginMethod public synchronized void close(PluginCall call) { closePort(); call.resolve(); }

    private synchronized void closePort() {
        generation++;
        mainHandler.removeCallbacks(permissionWatch);
        if (pendingOpen != null) { pendingOpen.reject("Підключення закрито"); pendingOpen = null; }
        if (io != null) { io.setListener(null); io.stop(); io = null; }
        if (port != null) { try { port.close(); } catch (Exception ignored) {} port = null; }
        if (connection != null) { connection.close(); connection = null; }
        selected = null;
    }

    @Override protected void handleOnDestroy() {
        closePort();
        if (chooser != null) chooser.dismiss();
        getContext().unregisterReceiver(receiver);
        worker.shutdownNow();
    }
}
