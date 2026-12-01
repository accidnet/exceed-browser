using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;

// Brand the pinned unsigned Chromium shell and window icons. chrome.exe uses
// IDR_MAINFRAME; chrome.dll uses numeric group 101 for the running browser window.
// Other groups (Incognito, PDF, etc.) stay intact.
internal static class BrandEngineIcon
{
    const ushort Language = 1033;
    const int FirstImageId = 60000;
    const string GroupName = "IDR_MAINFRAME";
    static readonly IntPtr IconType = (IntPtr)3, GroupType = (IntPtr)14;

    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
    [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr FindResourceEx(IntPtr module, IntPtr type, string name, ushort language);
    [DllImport("kernel32", EntryPoint = "FindResourceExW", SetLastError = true)]
    static extern IntPtr FindNumericResourceEx(IntPtr module, IntPtr type, IntPtr name, ushort language);
    [DllImport("kernel32", EntryPoint = "FindResourceW", SetLastError = true)]
    static extern IntPtr FindNumericResource(IntPtr module, IntPtr name, IntPtr type);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr BeginUpdateResource(string path, bool deleteExisting);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool UpdateResource(IntPtr edit, IntPtr type, string name, ushort language, byte[] data, uint size);
    [DllImport("kernel32", EntryPoint = "UpdateResourceW", SetLastError = true)]
    static extern bool UpdateImage(IntPtr edit, IntPtr type, IntPtr name, ushort language, byte[] data, uint size);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EndUpdateResource(IntPtr edit, bool discard);

    static void Check(bool success)
    {
        if (!success) throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    static void CheckTarget(string target, int count, ushort groupId)
    {
        using (var pe = new BinaryReader(File.OpenRead(target)))
        {
            pe.BaseStream.Position = 0x3c;
            int nt = pe.ReadInt32();
            pe.BaseStream.Position = nt;
            if (pe.ReadUInt32() != 0x4550) throw new InvalidDataException("Expected PE image");
            int optional = nt + 24;
            pe.BaseStream.Position = optional;
            if (pe.ReadUInt16() != 0x20b) throw new InvalidDataException("Expected PE32+");
            pe.BaseStream.Position = optional + 112 + 4 * 8;
            if (pe.ReadUInt64() != 0) throw new InvalidDataException("Cannot brand a signed engine");
        }
        IntPtr module = LoadLibraryEx(target, IntPtr.Zero, 2 /* LOAD_LIBRARY_AS_DATAFILE */);
        Check(module != IntPtr.Zero);
        try
        {
            IntPtr group = groupId == 0
                ? FindResourceEx(module, GroupType, GroupName, Language)
                : FindNumericResourceEx(module, GroupType, (IntPtr)groupId, Language);
            Check(group != IntPtr.Zero);
            for (int i = 0; i < count; i++)
                if (FindNumericResource(module, (IntPtr)(FirstImageId + i), IconType) != IntPtr.Zero)
                    throw new InvalidDataException("Reserved icon image ID already exists");
        }
        finally { FreeLibrary(module); }
    }

    static void Main(string[] args)
    {
        if (args.Length < 2 || args.Length > 3)
            throw new ArgumentException("BrandEngineIcon <staged PE> <exceed.ico> [numeric group ID]");
        ushort groupId = 0;
        if (args.Length == 3 && (!ushort.TryParse(args[2], out groupId) || groupId == 0))
            throw new ArgumentException("Numeric group ID must be between 1 and 65535");
        string target = Path.GetFullPath(args[0]);
        var ico = File.ReadAllBytes(args[1]);
        if (ico.Length < 6 || BitConverter.ToUInt32(ico, 0) != 0x10000)
            throw new InvalidDataException("Expected an ICO file");
        int count = BitConverter.ToUInt16(ico, 4);
        if (count < 1 || count > 32 || ico.Length < 6 + count * 16)
            throw new InvalidDataException("Invalid ICO directory");
        CheckTarget(target, count, groupId);

        IntPtr edit = BeginUpdateResource(target, false);
        Check(edit != IntPtr.Zero);
        try
        {
            byte[] group = new byte[6 + 14 * count];
            Array.Copy(ico, group, 6);
            for (int i = 0; i < count; i++)
            {
                int entry = 6 + 16 * i, grouped = 6 + 14 * i;
                int size = checked((int)BitConverter.ToUInt32(ico, entry + 8));
                int offset = checked((int)BitConverter.ToUInt32(ico, entry + 12));
                if (size == 0 || offset < 6 + 16 * count || offset > ico.Length - size)
                    throw new InvalidDataException("Invalid ICO image bounds");
                ushort id = checked((ushort)(FirstImageId + i));
                byte[] image = new byte[size];
                Array.Copy(ico, offset, image, 0, size);
                Check(UpdateImage(edit, IconType, (IntPtr)id, Language, image, (uint)size));
                Array.Copy(ico, entry, group, grouped, 12);
                Array.Copy(BitConverter.GetBytes(id), 0, group, grouped + 12, 2);
            }
            Check(groupId == 0
                ? UpdateResource(edit, GroupType, GroupName, Language, group, (uint)group.Length)
                : UpdateImage(edit, GroupType, (IntPtr)groupId, Language, group, (uint)group.Length));
        }
        catch
        {
            EndUpdateResource(edit, true);
            throw;
        }
        Check(EndUpdateResource(edit, false));
    }
}
